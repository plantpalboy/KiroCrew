"""The children the macOS walk reads now, and those it leaves for the end of the window.

An app can build a list row only when it is read, which costs a hundred times what a row
on the screen costs. So a list's children are read as two things: the whole ordered
list, and which of it is in view. The walk (``snapshot_macos._walk``) lists the rows in
view in place, with the row on each side of them, everything beside the list next, and
the other rows last.

:func:`children_of_list` splits one list, and :class:`Unread` says of a record what
stood beside it and was not read. Nothing here reads a row itself.
"""

from __future__ import annotations

from typing import Any, Iterable, Mapping, NamedTuple

from kiro_crew.computer_use import macos_ffi
from kiro_crew.computer_use.tree_cut import AFTER_ROWS
from kiro_crew.computer_use.types import (
    AX_CHILDREN,
    AX_DESCRIPTION,
    AX_EXPANDED,
    AX_ROLE,
    AX_ROWS,
    AX_SELECTED,
    AX_VALUE,
    AX_VISIBLE_CHILDREN,
    AX_VISIBLE_ROWS,
    TRAIT_EDITABLE,
    TRAIT_EXPANDED,
    TRAIT_SELECTED,
    UNREAD_ABOVE,
    UNREAD_BESIDE,
)

# The attributes a node's value text comes from, first non-empty wins. ``AXTitle`` is
# not one: the walk reads it once per node, into the record's title.
_VALUE_ATTRIBUTES: tuple[str, ...] = (AX_VALUE, AX_DESCRIPTION)
#: A table lists its columns beside its rows. Their children are the rows, or the cells
#: the rows hold, those out of view too.
AX_COLUMN_ROLE = "AXColumn"


class Siblings:
    """One container's children on the walk's stack, for the rows held for them.

    ``held_upto`` is the last child position a row is held for or already reached; the
    children are popped in position order, so a held row is spent when its child is
    popped.
    """

    __slots__ = ("count", "held_upto")

    def __init__(self, count: int) -> None:
        self.count = count
        self.held_upto = 0


class Entry(NamedTuple):
    """One node on the walk's stack."""

    element: Any
    depth: int
    #: False only for the caller's root.
    owned: bool = True
    #: The sibling group it is child ``position`` of, when the walk holds rows for it.
    run: "Siblings | None" = None
    position: int = 0
    #: Its position among its parent's children, after those of every element above it.
    place: tuple[int, ...] = ()


class Rows(NamedTuple):
    """The rows of one list, by position."""

    total: int
    #: Those in view, or ``None`` when the list does not say.
    view: "frozenset[int] | None"
    #: Those the walk takes. The child cap leaves the others out.
    kept: frozenset[int]


class Children(NamedTuple):
    """One node's children, each a retained element with its position."""

    now: list[tuple[Any, int]]
    #: List rows out of view, in the list's order.
    later: list[tuple[Any, int]] = []
    #: The columns of a list that has such rows.
    columns: list[tuple[Any, int]] = []
    rows: "Rows | None" = None
    capped: bool = False

    def every(self) -> list[Any]:
        """All of them in the container's order."""
        parts = (*self.now, *self.later, *self.columns)
        return [child for child, _ in sorted(parts, key=lambda at: at[1])]


class Unread:
    """Which list rows a walk did not finish: those it never took, and those with a place
    in *left*, their own or that of an element inside them."""

    def __init__(self, lists: Mapping[tuple[int, ...], Rows], left: Iterable[tuple[int, ...]]):
        self._lists = lists
        self._read = {at: set(rows.kept) for at, rows in lists.items()}
        for place in left:
            for depth, position in enumerate(place):
                self._read.get(place[:depth], set()).discard(position)
        self._first = {
            at: next(i for i in range(rows.total + 1) if i not in self._read[at])
            for at, rows in lists.items()
        }
        self.count = sum(rows.total - len(self._read[at]) for at, rows in lists.items())

    def beside(self, place: tuple[int, ...]) -> str:
        """What was not read near the record at *place*, by the list rows it is in.

        :data:`UNREAD_BESIDE` for a row right below an unread one, and for a row out of
        view right above one: nobody knows what it holds, and the person does not see the
        second. :data:`UNREAD_ABOVE` when only rows further up are missing.
        """
        found = ""
        for depth, position in enumerate(place):
            rows = self._lists.get(place[:depth])
            if rows is None or position >= AFTER_ROWS:
                continue
            read = self._read[place[:depth]]
            above = position > 0 and position - 1 not in read
            below = position + 1 < rows.total and position + 1 not in read
            hidden = rows.view is not None and position not in rows.view
            if above or (hidden and below):
                return UNREAD_BESIDE
            if self._first[place[:depth]] < position:
                found = UNREAD_ABOVE
        return found


def dedup_against(seen: list, found: list, limit: int) -> list:
    """Entries of *found* not already in *seen*, capped, releasing the rejects.

    Identity comparison via ``CFEqual``, see ``read_children`` in the walk. Rejected entries
    are released here rather than returned, because they are +1 references the walk
    owns and nothing downstream will ever see them again.

    Only reached when a node genuinely exposes children in more than one
    collection, which is the uncommon case; the single-collection path skips this
    scan entirely.
    """
    kept: list = []
    for child in found:
        if len(seen) + len(kept) >= limit or any(
            macos_ffi.same_element(child, other) for other in (*seen, *kept)
        ):
            macos_ffi.release_all([child])
            continue
        kept.append(child)
    return kept


def drop_self_references(parent: object, children: list) -> list:
    """*children* without any entry that IS *parent*, releasing the dropped ones.

    A degraded accessibility server can answer ``AXChildren`` with the element
    itself (measured on macOS 26.5: an ``AXApplication`` listed as its own first
    child). Walking that entry pushes the same element one level deeper on every
    pass, so the walk renders one node repeated to the node budget, reports itself
    truncated, and the fail-closed capture rule then suppresses the screenshot for
    a reason that does not describe the window. The dropped entry is the element
    already being classified, so ``saw_secure`` loses nothing.
    """
    kept: list = []
    for child in children:
        if macos_ffi.same_element(child, parent):
            macos_ffi.release_all([child])
            continue
        kept.append(child)
    return kept


def first_text(element: object) -> tuple[str, bool]:
    """First non-empty text attribute of *element* (value, then description), and whether it
    is the description.

    ``AXTitle`` is never read here: the walk already read it for the title, so a
    node neither reports the same string twice nor pays a second round trip for a
    title it found empty. ``AXDescription`` is the last resort: icon-only buttons
    carry their meaning ONLY there, and without it the model sees an unlabelled
    button it cannot reason about.
    """
    for name in _VALUE_ATTRIBUTES:
        text = macos_ffi.ax_str(element, name)
        if text:
            return text, name == AX_DESCRIPTION
    return "", False


def traits(element: object, *, secure: bool) -> tuple[str, ...]:
    """Observed trait words for *element* (``selected``, ``expanded``, ``editable``).

    Each source attribute is read as a TRI-STATE and only a definite ``True``
    produces a word: ``AXSelected`` is absent on the great majority of elements,
    and turning absent into ``not selected`` would attach a trait to every node in
    the tree.

    ``editable`` comes from ``AXUIElementIsAttributeSettable(AXValue)`` rather than
    from ``AXEnabled``, because those answer different questions: a read-only text
    field (a disabled form input, a log pane) reports ``AXEnabled=true`` with a
    readable value, and typing into it silently does nothing. This is the trait that
    turns that dead end into something the model can see before it acts.

    A *secure* element gets NO traits. Not for tidiness: ``editable`` would confirm
    the password box accepts input, and the established rule for a secure node is
    that only its existence is disclosed, for the same reason its title and value are
    withheld.
    """
    if secure:
        return ()
    words: list[str] = []
    if macos_ffi.ax_bool_opt(element, AX_SELECTED) is True:
        words.append(TRAIT_SELECTED)
    if macos_ffi.ax_bool_opt(element, AX_EXPANDED) is True:
        words.append(TRAIT_EXPANDED)
    if macos_ffi.ax_is_settable(element, AX_VALUE):
        words.append(TRAIT_EDITABLE)
    return tuple(words)


def children_of_list(element: Any, limit: int, *, from_the_top: bool = False) -> Children:
    """The children of a row-bearing *element*, at most *limit* of them.

    The rows are ``AXRows``, or the children of a list that has none, and
    ``AXVisibleRows`` or ``AXVisibleChildren`` says which are in view. Those and the row on
    each side of them take the allowance first, then what is no row, then the other rows
    in order. A list that names no visible subset has every row in view as far as anyone can
    tell, and so has every list with *from_the_top*: its rows are read in order.
    """
    visible = () if from_the_top else (AX_VISIBLE_ROWS, AX_VISIBLE_CHILDREN)
    for name in (AX_ROWS, AX_CHILDREN, AX_VISIBLE_CHILDREN):
        rows = macos_ffi.ax_ordered(element, name, visible, limit=limit)
        if rows.total:
            break
    beside, more = macos_ffi.ax_elements_outside(
        element, (AX_CHILDREN, AX_VISIBLE_CHILDREN), element, name, limit=limit
    )
    listed = [at for at in rows.kept if not macos_ffi.same_element(at[0], element)]
    macos_ffi.release_all(
        [child for child, _ in rows.kept if macos_ffi.same_element(child, element)]
    )
    beside = drop_self_references(element, beside)
    now = [at for at in listed if rows.visible is None or at[1] in rows.around]
    later = [at for at in listed if rows.visible is not None and at[1] not in rows.around]
    room = limit - len(now)
    macos_ffi.release_all(beside[room:])
    del beside[room:]
    room -= len(beside)
    macos_ffi.release_all([child for child, _ in later[room:]])
    dropped = {position for _, position in later[room:]}
    del later[room:]
    kept = frozenset(position for _, position in rows.kept if position not in dropped)
    columns: list[tuple[Any, int]] = []
    for at, child in enumerate(beside):
        # A column holds the rows out of view too, so it is as slow as they are.
        late = later and macos_ffi.ax_str(child, AX_ROLE) == AX_COLUMN_ROLE
        (columns if late else now).append((child, AFTER_ROWS + at))
    capped = more or len(kept) < rows.total or room == 0
    return Children(now, later, columns, Rows(rows.total, rows.visible, kept), capped)
