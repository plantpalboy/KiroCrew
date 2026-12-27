"""Which background jobs Kiro Crew moved to the background by hand.

KAS names the moment a call moved to the background as its job's start. A call KAS
moves itself moved a fixed time after its command began
(``dashboard.background_job_relief._AUTO_MOVE_SECS``). A call a person moved, with the
Stop-and-background button or a steer, moved at any moment, so its job's start says
nothing of when its command began. A memory stop that ties a job to its command by start
time must not tie this one: the command started nearest that moment may be another one,
run in the foreground (``background_job_relief.job_start``).

Both moves go through ``background_tasks.provider_job_call`` with ``METHOD_JOB_MOVE``,
which records the call before it asks and the job KAS names after. The record lives on
the store (``BackgroundTaskStore.hand_moved``), bounded by :data:`MOVED_MAX`.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from kiro_crew.agent_sdk.background_tasks import BackgroundTask, BackgroundTaskStore

#: The most call and job ids kept; the oldest go first. A job lives a few hours at most.
MOVED_MAX = 1024


def note(store: BackgroundTaskStore, *ids: Any) -> None:
    """Record each of *ids* that is a plain id: a moved call's, or the job it moved to."""
    from kiro_crew.agent_sdk.background_tasks import plain_id

    for raw in ids:
        found = plain_id(raw)
        if found is None:
            continue
        store.hand_moved[found] = None
        store.hand_moved.move_to_end(found)
    while len(store.hand_moved) > MOVED_MAX:
        store.hand_moved.popitem(last=False)


def moved_by_hand(store: BackgroundTaskStore, task: BackgroundTask) -> bool:
    """Whether *task* is a job a person moved to the background while its call ran."""
    return task.id in store.hand_moved or (
        task.tool_call_id is not None and task.tool_call_id in store.hand_moved
    )
