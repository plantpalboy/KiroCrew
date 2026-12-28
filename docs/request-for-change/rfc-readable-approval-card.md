---
title: Readable approval card — say why it asked, what each step does, and what cannot be undone
status: draft
author: buluoray (drafted with an agent session)
created: 2026-12-27
last-audited: 2026-12-27
audited-at: cf7d8abe828
doc-pr: null
implementation-prs: []
tracking-issues: [57182]
supersedes: []
superseded-by: []
---

# RFC: Readable approval card

Status: draft. Nothing is built and this document changes no code. Code references name symbols and were read at `cf7d8abe828`.

## Summary

A person approving a long shell command on a phone sees a wall of text. This RFC proposes a card whose face says one thing first: what will be destroyed. Below it is every step, one quiet line each, with the steps that cannot be undone in red, and the two buttons. The gateway gets this by parsing the real command. No model writes it. The exact command and the reason for the card are one tap away.

It changes what a card shows. It does not change which calls raise a card or what an approval allows.

## Motivation

buluoray, 2026-12-27, on a phone screenshot of a card: "这个命令人类怎么看得懂？系统能不能帮忙拆解成可读性强的格式甚至可视化？加上解释每个命令的含义？" (How can a person understand this command? Can the system break it into something readable, even visual, and explain each command?)

The card was the one a Bot's chat shows for a worker's request (`CrewApprovalCards`). Four separate things made it unreadable:

| What the person saw | Why |
|---|---|
| The command as bold running text with no line breaks | The full `CrewApprovalCard` prints `approval.tool` in a `<p>`. For this call the tool title was the whole command, so it was drawn as the tool's name, with newlines collapsed. The `<pre>` with the real input sits below it. |
| A subtitle about pull request checks, unrelated to the command | The `task` line is the worker list's line: the worker's ledger summary, else its item title (`useCrewWorkerSummary`). It is the last progress report, written before this command existed. |
| No reason for the card | The gate knows which rule set the chat's mode aside. The chat shows a line for some of them (`_declined_grant_notices`). The relayed card receives only `_card_marks`, which carries none of those lines ([#57182](https://github.com/kirodotdev/KiroCrew/issues/57182)). |
| Buttons out of view | The stack's container is `max-h-[45vh] overflow-y-auto`, and the buttons follow the unbounded title. |

### Why it asked although its owner uses YOLO

The card does not say. From the code, YOLO set from a chat's menu reaches that chat only ([#57144](https://github.com/kirodotdev/KiroCrew/pull/57144), `chat_yolo_reaches`), so YOLO on a Bot's chat does not by itself cover a worker's chat. Some turns also take no grant at all (`turn_grant`, `turn_follows_chat_mode`). Which of these applied to the reported card was not read from a live log. A person cannot be expected to know these rules, so the card has to be able to say which one applied. This describes the code at the commit named above; see Decided for what is to change.

## Goals

1. On a 390 px wide phone, a person sees within a few seconds what will be destroyed, every step, which steps cannot be undone, which the card could not read, and both buttons.
2. Every statement in that view is derived from the bytes being approved, or from the gate's own decision.
3. The exact command, with its line breaks, and the reason for the card are reachable in one tap.

## Non-goals

- Changing which calls ask, how often, or in which mode. The decision that [only the owner adds an approval card](../decisions/2026-12-22-only-the-owner-adds-an-approval-card.md) stands unchanged.
- Judging a command "safe", or approving anything from the outline.
- A full shell or Python interpreter. What the parser cannot read is shown as not read.
- A model-written explanation (see Alternatives).

## Design

### Layout, top to bottom

![Phone, dark](assets/approval-card-readable/phone-dark.png)

1. **Who.** "“name” wants to", with the name of the background chat.
2. **Headline.** One large line naming what gets deleted, such as "Delete 1 server and 1 firewall group".
3. **Every step**, in order, one line each, in aligned columns: number, verb, object. A step that cannot be undone has red text. A step the card could not read ends in "not read".
4. **One quiet line.** "Red steps cannot be undone", and "Full command ›".
5. **Reject** and **Allow**, fixed at the card's bottom edge. Allow means allow once.

Rows are separated by hairlines only: no stripe down the left of a card or a row, no tinted box per row, no count pills. The face has no reason paragraph. It uses the components of the dashboard's approval card.

"Full command" opens the detail view: why the card appeared (one gateway sentence from a fixed list, linking to the setting that controls it), the agent's stated reason labelled as the agent's words (`stated_reason`), and the full command.

Desktop is the same card, centred.

![Desktop, light](assets/approval-card-readable/desktop-light.png)

The other two renderings: [phone, light](assets/approval-card-readable/phone-light.png) and [desktop, dark](assets/approval-card-readable/desktop-dark.png). The mockups use an illustrative command, and their words are not final.

When the card cannot fill this shape:

- **Nothing irreversible found.** The headline counts the steps ("Run 7 steps"), and the not-read marks stay. It never says the command is safe.
- **Many steps.** All are listed. The list scrolls and the buttons stay in view. Red steps keep their order, and the headline names them even while they are out of view.

### What comes from where

| Part | Source | Can the model steer it |
|---|---|---|
| Why the card appeared (detail view) | the gate's decline code | no |
| Step kind, target, marks | a parser over the approved bytes | only by changing the bytes |
| Cannot be undone | `soft_confirm` catalog rows, plus a small table for local commands that destroy files or history | no |
| What the agent says | the call's stated reason | yes, so it is labelled, collapsed, and never changes a mark or a button |
| Full command | the redacted input, as today | it is the request |

The model wrote the command and the reason. An explanation written by that model, or by another model reading that text (comments, heredocs and file names included), can be talked into saying "only reads files". A person trusts a system-looking sentence more than a raw command, so a wrong one is worse than none. The headline and the outline are therefore computed, and prose from the agent is shown only as a quotation in the detail view.

### The outline

A gateway function returns `steps[]` beside `tool_input` on the permission row and the coordinator record: `{kind, verb, target, undo, span}`. It reads with `shell_commands.read_commands(..., heredocs=True)`, the reader `soft_confirm` already uses. That reader splits on live separators and keeps heredoc bodies with their command. `soft_confirm` built on it also finds a cloud verb called through a one-line shell function.

Kinds: `read`, `write`, `delete`, `network`, `cloud`, `program` (runs a script or inline code) and `unknown`. Sentences are fixed catalog templates, translated like any UI string.

Rules that keep it honest:

- **Unknown is marked.** A step the table does not name is "not read", with its program word. It is never folded away. There is no green mark.
- **Inline and file programs are not read.** Inline Python shows "Python written in the command, 12 lines. Not read". A script file shows its name and "its code is not in this command". `ssh`, `bash -c`, `eval` and remote-run wrappers say the same.
- **Nothing is folded or dropped.** Every step has its own line, read-only steps included.
- **Comments are not shown** in the outline.
- **A parse failure or a timeout** shows no headline or outline and says "Could not break this command into steps". The full command then opens by default.
- **Targets are attacker text.** They go through the same redaction and `showInvisible` as the input and draw as inert monospace. A shortened one keeps both ends and expands on tap.
- **No mark means "nothing known", not "safe".** The "not read" marks are on the same card face as the red steps.

### Other card defects

These need no design decision and can ship first as ordinary fixes: never print a shell command as the tool name; drop the worker summary from the approval card, or label it "Working on" inside the details; keep the buttons outside the scrolling region.

### Where it applies

The chat `ApprovalCard`, both `CrewApprovalCards` forms (full and compact) and the notification card. Channel cards, Slack included, get the headline and the steps in a later step.

## Earlier work this builds on

- [#36134](https://github.com/kirodotdev/KiroCrew/issues/36134) and [#36150](https://github.com/kirodotdev/KiroCrew/pull/36150): the card redesign, with one command box and Allow once as the filled button.
- [#9988](https://github.com/kirodotdev/KiroCrew/issues/9988): deterministic tool-call titles, never model prose.
- [#59474](https://github.com/kirodotdev/KiroCrew/pull/59474): the agent's stated reason on the notification card.
- [#46400](https://github.com/kirodotdev/KiroCrew/issues/46400): long commands pushing card controls away.
- [#52918](https://github.com/kirodotdev/KiroCrew/issues/52918): hidden characters in approval views.

## Security considerations

- The outline is a reading aid. No gate, grant or audit reads it.
- The main risk is a wrong outline: a person approves because a destructive step was not marked. Mitigations: unread steps are marked on the face, nothing is marked green, the full command is one tap away, and a test corpus requires every catalog row in each wrapper form to produce a delete or cloud mark, or "Not read".
- Redaction runs before the outline is built, so a target never holds bytes the card's input hides.
- Parsing runs off the event loop within the reader's own re-read budget.

## Rollout

1. Fix the card defects above.
2. Carry the gate's reason to every card form (closes #57182 for the relayed cards).
3. Add the outline and the new card face for shell calls.
4. Extend to channel cards.

## Alternatives considered

- **A model explains the command.** Rejected for the default view, for the reason in "What comes from where". An on-demand "Explain" button is not proposed either.
- **Syntax highlighting only.** Cheap, but it does not answer what cannot be undone.
- **Ask the agent to write shorter commands.** It depends on the agent. The card must work for any command.
- **Hide the raw command behind the outline entirely.** Rejected: the person approves bytes, not a summary.

## Proposed answers

- **One press, also for a step that cannot be undone.** No second tap. The headline and the red steps carry the warning.
- **No button that asks a model to explain.**
- **A script written inside the command is "Not read"**, with its line count. The full text stays one tap away.

Nothing in this RFC changes when a card appears.

## Decided

- **A chat's YOLO should cover the background chats it creates.** A separate change does that, not this RFC. The reason sentence therefore states only the mode of the chat that asks, and never says that another chat's YOLO cannot reach it.
