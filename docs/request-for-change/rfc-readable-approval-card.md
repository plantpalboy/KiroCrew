---
title: Readable approval card — help a person decide whether to press Allow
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

A person stopped in the middle of other work gets an approval card on a phone. They need to decide in seconds whether pressing Allow is safe for them. Today the card shows a wall of command text.

This RFC proposes that the card answer four questions first: why this is being run, whose things it touches, what is lost if it is wrong, and why the person is being asked. Below them is every step with a one-line explanation, including what the scripts it runs do. The gateway computes all of it. No model writes it. The exact command is one tap away.

It does not change which calls raise a card. It changes one thing about an approval: it is void if a script the card read has changed (see Binding the approval to the files).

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

1. On a 390 px wide phone, the first screen answers the four questions below, in that order.
2. Every step has one line saying what it does, and a script step lists what the script does.
3. Every statement is computed from the bytes being approved, the files they run, the gateway's own records, or its own decision. A missing fact is shown as missing.
4. The exact command, with its line breaks, is one tap away.

## Non-goals

- Changing which calls ask, how often, or in which mode. The decision that [only the owner adds an approval card](../decisions/2026-12-22-only-the-owner-adds-an-approval-card.md) stands unchanged.
- Telling a person that a command or a script is safe, or approving anything from the card's analysis.
- A full shell or Python interpreter. What cannot be read is shown as not checked, with the reason.
- A model-written explanation (see Alternatives).

## Design

### Layout, top to bottom

![Phone, dark](assets/approval-card-readable/phone-dark.png)

1. **Who is asking.** The name of the background chat.
2. **Why this run.** One large line, such as "Cleanup: delete the server and firewall group this chat created".
3. **Owner.** Whose things these are, by name. The id is in the step.
4. **Risk.** Which steps cannot be undone, and what is lost.
5. **Why asked.** One sentence, such as "YOLO is off for this background chat."
6. **Every step**, numbered, each with a one-line explanation. A script step lists its sub-steps. A step that cannot be undone has red text.
7. **View full command**, then **Reject** and **Allow once**. The buttons stay at the card's bottom edge and the steps scroll.

Rows are separated by space and hairlines only: no stripe down the left of a card or a row, no tinted box per row, no count pills. Desktop is the same card, centred.

![Desktop, light](assets/approval-card-readable/desktop-light.png)

The other two renderings: [phone, light](assets/approval-card-readable/phone-light.png) and [desktop, dark](assets/approval-card-readable/desktop-dark.png). The stills show the whole card, taller than a phone screen. They use an illustrative command, names and script contents, and their words are not final.

### The four answers

| Answer | Computed from | When it cannot be computed |
|---|---|---|
| Why this run | fixed rules over the steps and the ownership result. "Cleanup" needs every irreversible step to delete something this chat created | the line names the effect only ("Delete 1 server and 1 firewall group"), or counts the steps when nothing is irreversible. No purpose is guessed |
| Owner | the ids in the delete steps, matched exactly against the recorded results of earlier create calls in this chat | "Cannot tell who created this" |
| Risk | the catalog entry for each irreversible operation, with its fixed sentence on what is lost | "Crew cannot tell what is lost". With no irreversible step found: "No irreversible step was recognised", never "safe" |
| Why asked | the gate's decline code | "Crew has no recorded reason" |

**Owner** has three results:

- **Created by this chat**, with the time and the name the create call gave.
- **Not created by this chat**, only when the chat's records are complete from its start, and every earlier command and script in it was fully read and made no such thing.
- **Cannot tell**, in every other case.

A create result is what a command printed. A model writes the command, so the record can be faked. It helps a person recognise their own things. It never loosens a gate, and the card says "created by this chat", not "safe to delete".

The agent's stated reason for the call (`stated_reason`) is shown only under "View full command", labelled as the agent's words. It never fills any of the four answers.

### Steps and explanations

A gateway function returns `steps[]` beside `tool_input` on the permission row and the coordinator record: `{kind, verb, target, explanation, undo, span, substeps}`. It reads with `shell_commands.read_commands(..., heredocs=True)`, the reader `soft_confirm` already uses. That reader splits on live separators and keeps heredoc bodies with their command.

Kinds: `read`, `write`, `delete`, `network`, `cloud`, `program` and `unknown`. Explanations are fixed catalog templates keyed by the program and verb, translated like any UI string. A command the catalog does not know says "Crew does not know this command" and is marked "Not checked".

- Every step has its own line. Nothing is grouped or dropped.
- Comments are not shown.
- Targets are attacker text. They go through the same redaction and `showInvisible` as the input and draw as inert monospace.
- A parse failure or a timeout shows no steps and says "Could not break this command into steps". The full command then opens by default.

### Reading the scripts

The card reads what a command runs, so it can list sub-steps.

| Script | Where its content comes from |
|---|---|
| Inline or heredoc code | the command itself |
| A file that an earlier step of the same command writes | the command itself, when the written text is there. Otherwise not checked |
| A file already on this machine | the file |

Shell scripts go through the same reader as the command. For Python and other languages the card reports only recognised delete, write, network, cloud and program-start calls, under the line "Only recognised actions are listed". It never says a script is safe.

A file is read only when all of these hold: its path is literal in the command; it is a regular file, opened without following a link (`open_regular_nofollow`); its resolved path is not protected (`is_sensitive_path`), checked before opening; it is under 256 KB; and it is at most one script deep from the command. The number of files per command is capped. The gateway reads it off the event loop.

Script content never appears on the card. Only operation kinds and redacted targets do. Credential and other protected paths are never opened for this.

Otherwise the step shows "Not checked" and one reason: the path is decided at run time; the file is on another machine or in another environment; it is protected; it is too large; it is missing or not a regular file; or scripts are nested too deeply.

### Binding the approval to the files

The gateway records a hash of each file it read. When the person presses Allow once, it reads them again. If one changed or disappeared, that approval is void and a new card is raised.

This has limits, and the RFC does not hide them:

- A file can still change between the second read and the moment the shell opens it.
- An earlier step of the same command can change a later script in ways the card cannot see.
- Imported modules, sourced files past the depth limit, and programs a script starts are not hashed.
- "Recognised actions" is not every action. Code can hide what it does.

### Other card defects

These need no design decision and can ship first as ordinary fixes: never print a shell command as the tool name; drop the worker summary from the approval card, or label it "Working on" inside the details; keep the buttons outside the scrolling region.

### Where it applies

The chat `ApprovalCard`, both `CrewApprovalCards` forms (full and compact) and the notification card. Channel cards, Slack included, get the four answers and the steps in a later step.

## Earlier work this builds on

- [#36134](https://github.com/kirodotdev/KiroCrew/issues/36134) and [#36150](https://github.com/kirodotdev/KiroCrew/pull/36150): the card redesign, with one command box and Allow once as the filled button.
- [#9988](https://github.com/kirodotdev/KiroCrew/issues/9988): deterministic tool-call titles, never model prose.
- [#59474](https://github.com/kirodotdev/KiroCrew/pull/59474): the agent's stated reason on the notification card.
- [#46400](https://github.com/kirodotdev/KiroCrew/issues/46400): long commands pushing card controls away.
- [#52918](https://github.com/kirodotdev/KiroCrew/issues/52918): hidden characters in approval views.

## Security considerations

- The analysis is a reading aid. No gate or grant reads it. The only new gate effect is the hash check, which can only void an approval.
- Reading a file that a command names is new gateway file access. The rules under Reading the scripts apply before any byte is read.
- The main risk is a wrong card: a person approves because a destructive action was not marked. Mitigations: missing facts are shown as missing, nothing is marked safe, the full command is one tap away, and a test corpus requires every catalog row in each wrapper form to produce a delete or cloud mark, or "Not checked".
- Redaction runs before the card is built, so it never shows bytes the card's input hides.

## Rollout

1. Fix the card defects above.
2. Put the reason for the card on every card form (closes #57182 for the relayed cards).
3. Add the steps and explanations, then the risk line.
4. Read inline and local scripts, with the hash check.
5. Add the owner answer and the "why this run" rules.
6. Extend to channel cards.

## Alternatives considered

- **A model explains the command.** Rejected for the default view, for the reason in "What comes from where". An on-demand "Explain" button is not proposed either.
- **Syntax highlighting only.** Cheap, but it does not answer any of the four questions.
- **Not reading scripts.** Simpler and needs no file access, but the step that matters most then says nothing.
- **Ask the agent to write shorter commands.** It depends on the agent. The card must work for any command.
- **Hide the raw command behind the analysis entirely.** Rejected: the person approves bytes, not a summary.

## Proposed answers

- **One press, also for a step that cannot be undone.** No second tap. The risk line and the red steps carry the warning.
- **No button that asks a model to explain.**
- **Scripts are read** as described above, and an approval is void when a read file changes.

## Decided

- **A chat's YOLO should cover the background chats it creates.** A separate change does that, not this RFC. The "Why asked" sentence therefore states only the mode of the chat that asks, and never says that another chat's YOLO cannot reach it.
