---
title: Readable approval card — let a person check the command before pressing Allow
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

A person stopped in the middle of other work gets an approval card on a phone. To press Allow they must be able to trust the command. A wall of command text earns no trust, and neither does a count of steps. A person who has never seen `grep` or a script must be able to understand the command and check it.

This RFC proposes three layers:

1. **A conclusion**: why this is being run, whose things it touches, what is lost if it is wrong, and why the person is being asked.
2. **The command in a code-editor view**: the real command with line numbers and syntax colours, and above each step a heading, outside the code, that says what it will do. Scripts and inline code are read and their actions are listed too.
3. **Every known piece is a small button**: a program, flag, path or operator. Hover, focus or tap shows its plain meaning. A script opens in place, in the same style.

The gateway computes all of it from the command, the files it runs and its own records. Descriptions come from a rule table in the product, never from the agent or from a model reading the agent's text. What the table does not know is shown as not recognised.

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

## Three readers, one card

There is no mode or setting. The same card serves all three.

| Reader | What they use | What they see |
|---|---|---|
| Reads raw commands fast | the Raw tab | the command as sent |
| Knows most commands, has no time | the step headings | the four answers, then every step's effect |
| Knows no commands and trusts the agent, so presses Allow on anything | the confirm button | when something cannot be undone, the button says what it does ("Delete 1 server"), not "Allow" |

The third reader may read nothing else, so the button carries the loss. It adds no dialog and no second press.

## Goals

1. On a 390 px wide phone, the first screen answers the four questions, in that order, and the steps start below them.
2. A person who knows no shell commands can follow the steps and check any of them.
3. Every statement is computed from the bytes being approved, the files they run, the gateway's own records, or its own decision. A missing fact is shown as missing.
4. The command is on the card twice: without its comments in Visual, and as sent in Raw.

## Non-goals

- Changing which calls ask, how often, or in which mode. The decision that [only the owner adds an approval card](../decisions/2026-12-22-only-the-owner-adds-an-approval-card.md) stands unchanged.
- Telling a person that a command or a script is safe, or approving anything from the card's analysis.
- A full shell or Python interpreter. What cannot be read is shown as not checked, with the reason.
- A model-written explanation (see Alternatives).

## Design

### The three layers

![Phone, dark](assets/approval-card-readable/phone-dark.png)

**Conclusion.** The name of the background chat, then one large line for why this run, then three labelled rows: owner, risk and why asked.

**Two tabs.** Under the "Why asked" row a switch offers Visual and Raw. Visual is the default and is the card described here. Raw is the command text as the agent sent it, comments included. The only change is line breaks added for reading after command separators, never inside quotes or a heredoc. Raw has no buttons in the text, no headings and no popovers. The same redaction and `showInvisible` apply to it. Reject and the confirm button stay under both tabs.

![Phone, the Raw tab](assets/approval-card-readable/phone-raw.png)

**The editor view.** The Visual tab shows the command itself in code blocks, in a monospace font, with line numbers and syntax colours. Above each step's block a heading says what it will do: "Write script last.sh (replaces any file of that name)", "Permanently delete server crew-verify-box". A script's actions are listed under it, starting "In the script". No step is folded or grouped. The heading for a step that cannot be undone is red. A step whose content could not be read says "Not checked". The look alone separates these headings from code, and no line on the card explains it. A heading names the effect, not the program that causes it.

**Why descriptions sit outside the code.** The agent writes the command, so it can write text that imitates the card. Everything the card says is product UI: the normal UI font, no "#", never on the code background. Everything inside a code block comes from the command or script.

**Comments are not shown in Visual.** A comment does nothing when the code runs, and the agent can use one to argue for approval. The card leaves out every comment in the command, in a heredoc body it reads as code, and in script text. Only a comment that the parser for that language identifies is left out. A "#" inside a string, or in heredoc data that is not code, stays. A first-line "#!" is not a comment here, because it picks the program that runs, so it stays. Where no parser can tell, the text stays. Line numbers count the lines shown. The hash check still covers the whole file, comments included.

For scripts and code, "every step" means every recognised action.

**Buttons in the code.** Each program, subcommand, flag, path and call that the rule table knows is drawn as a small button inside its line: light fill, thin rounded border, space around the text. A button never wraps inside itself. Hover, focus and press change how it looks, and open a popover beside it with the plain meaning. A short name or function defined earlier in the command is described by what it stands for. A phone uses a tap. Operators, heredoc end markers, language keywords, argument names and literals stay plain text, and so does anything with no known meaning. Line numbers share the text baseline of their line. One hint line above the view says to hover, or on a phone to tap. The buttons use the product's existing chip styling and popover.

![Phone, a script opened and a popover showing](assets/approval-card-readable/phone-step-open.png)

**Scripts.** A script file opens in place under its line, in the same style, with a system description outside the code above each of its lines, and the list of scripts it uses. Inline code is part of the command, and a long body folds behind a button that names its line range. A line the rule table does not know is shown as written and says "Line not recognised". A script that cannot be read says so and why.

**Reject** and the confirm button sit at the bottom. The confirm button uses the destructive colour when it names an irreversible action. They stay in view and the rest scrolls. There is no stripe or coloured bar down the left of the card or the code, and there are no count pills. Desktop is the same card, wider and centred.

**The confirm button.** With nothing irreversible it reads "Allow once". Otherwise it names what cannot be undone, from the same catalog entries as the risk line, such as "Delete 1 server and 1 firewall group". With more than two kinds it gives the total ("Delete 5 items"). It still allows this call once.

![Desktop, light](assets/approval-card-readable/desktop-light.png)

The other renderings: [phone, light](assets/approval-card-readable/phone-light.png) and [desktop, dark](assets/approval-card-readable/desktop-dark.png). The stills show the whole card, taller than a phone screen. They use an illustrative command, names and script contents, and their words are not final.

### The four answers

| Answer | Computed from | When it cannot be computed |
|---|---|---|
| Why this run | fixed rules over the steps and the ownership result. "Cleanup" needs every irreversible step to delete something this chat created | the line names the effect only ("Delete 1 server and 1 firewall group"), or counts the steps when nothing is irreversible. No purpose is guessed |
| Owner | the ids in the delete steps, matched exactly against the recorded results of earlier create calls in this chat | "Cannot tell who created this" |
| Risk | the catalog entry for each irreversible operation, with its fixed sentence on what is lost. A second line says so when something that will run was not checked | "Crew cannot tell what is lost". With no irreversible step found: "No irreversible step was recognised", never "safe" |
| Why asked | the gate's decline code | "Crew has no recorded reason" |

**Owner** has three results:

- **Created by this chat**, with the time and the name the create call gave.
- **Not created by this chat**, only when the chat's records are complete from its start, and every earlier command and script in it was fully read and made no such thing.
- **Cannot tell**, in every other case.

A create result is what a command printed. A model writes the command, so the record can be faked. It helps a person recognise their own things. It never loosens a gate, and the card says "created by this chat", not "safe to delete".

The agent's stated reason for the call (`stated_reason`) is shown only below the editor view, folded, labelled as the agent's words. It never fills any of the four answers.

### The steps and the rule table

A gateway function returns `steps[]` beside `tool_input` on the permission row and the coordinator record: `{kind, place, effect, raw span, parts, undo, substeps}`. It reads with `shell_commands.read_commands(..., heredocs=True)`, the reader `soft_confirm` already uses. That reader splits on live separators and keeps heredoc bodies with their command.

Kinds: `read`, `write`, `delete`, `network`, `cloud`, `program` and `unknown`.

**The rule table** is data in the product, reviewed like code and translated like any UI string. Its scope:

- programs and their subcommands, such as `grep`, `cd`, `git commit`, `aws ec2 terminate-instances`;
- their common flags, and what each target position means;
- shell forms: pipes, redirects, `&&`, loops, variables assigned in the command, short functions;
- line descriptions for script languages: imports, file, network, cloud and program-start calls, with their arguments;
- the recognised delete, write, network, cloud and program-start calls of Python and other script languages.

A program the table does not know is a step that says "Not recognised", with its name. A flag or part it does not know is a row that says the same. Nothing is guessed from a name. Comments are never read as descriptions.

- Every command becomes at least one step. Nothing is grouped or dropped.
- Targets are attacker text. They go through the same redaction and `showInvisible` as the input and draw as inert monospace.
- A parse failure or a timeout shows the raw command with no step headings and no buttons, and says "Could not break this command into steps".

### How much the table can cover

Measured on 14,841 distinct shell commands that coding agents ran while working on this repository. Only counts were taken. The most used programs and flags were chosen from one random half, and the figures are for the other half.

| Table size (programs / flags) | Single commands whose program is known | Whole runs with every program known | Every program and flag known | Same, and no inline code or script |
|---|---|---|---|---|
| 20 / 50 | 79% | 49% | 22% | 16% |
| 50 / 150 | 92% | 73% | 49% | 37% |
| 100 / 300 | 96% | 86% | 69% | 49% |
| 200 / 600 | 99% | 93% | 81% | 56% |

The typical run held 5 commands. Of all runs, 18% held a heredoc, 16% inline code and 23% a script file.

Read these as upper bounds. They count a program or flag as known, not as described well. They do not measure target positions, or calls or lines inside scripts. Line descriptions for scripts are not measured at all, so "Line not recognised" may be the most common line at first. They come from one kind of work. So "Not recognised" will be common at first, and a first table should aim for at least the third row.

### Reading the scripts

The card reads what a command runs, so it can list those actions as steps and show the text to the person.

| Script | Where its content comes from |
|---|---|
| Inline or heredoc code | the command itself |
| A file that an earlier step of the same command writes | the command itself, when the written text is there. Otherwise not checked |
| A file already on this machine | the file |

Shell scripts go through the same reader and rule table as the command. The full text is shown when its step is opened. For Python and other languages the card lists only recognised delete, write, network, cloud and program-start calls, under the line "For scripts and code, only recognised actions are listed". It never says a script is safe.

A file is read only when all of these hold: its path is literal in the command; it is a regular file, opened without following a link (`open_regular_nofollow`); its resolved path is not protected (`is_sensitive_path`), checked before opening; it is under 256 KB; and it is at most one script deep from the command. The number of files per command is capped. The gateway reads it off the event loop.

A script's text goes through the same redaction and `showInvisible` as the input before it reaches the card, and draws as inert monospace. A credential file or other protected path is never opened, so its content never appears. Redaction matches known secret shapes; a secret of another shape written inside a script would be shown to the person approving. Comments are left out as described above.

Otherwise the step shows "Not checked" and one reason: the path is decided at run time; the file is on another machine or in another environment; it is protected; it is too large; it is missing or not a regular file; or scripts are nested too deeply.

### Binding the approval to the files

The gateway records a hash of each file it read. When the person presses the confirm button, it reads them again. If one changed or disappeared, that approval is void and a new card is raised.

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

- The agent can write text that imitates the card, in a comment or a string. Visual shows no comments, and Raw shows them as plain text with nothing around them that looks like the card. System descriptions never appear inside a code block, and code text never takes system styling.
- The analysis is a reading aid. No gate or grant reads it. The only new gate effect is the hash check, which can only void an approval.
- Reading a file that a command names is new gateway file access. The rules under Reading the scripts apply before any byte is read.
- The main risk is a wrong card: a person approves because a destructive action was not marked. Mitigations: missing facts are shown as missing, nothing is marked safe, the command is on the card, and a test corpus requires every catalog row in each wrapper form to produce a delete or cloud mark, or "Not checked".
- Redaction runs before the card is built, so it never shows bytes the card's input hides.
- Showing script text sends file content to every surface that draws the card. A script's text is sent only when the script is opened, and only to surfaces that may already see the command.

## Rollout

1. Fix the card defects above.
2. Put the reason for the card on every card form (closes #57182 for the relayed cards).
3. Add the rule table, the editor view with its buttons, the risk line and the named confirm button.
4. Read inline and local scripts, show their text line by line, with the hash check.
5. Add the owner answer and the "why this run" rules.
6. Extend to channel cards.

## Alternatives considered

- **A model explains the command.** Rejected for the default view, for the reason in "What comes from where". An on-demand "Explain" button is not proposed either.
- **Syntax highlighting only.** Cheap, but it does not answer any of the four questions.
- **Not reading scripts.** Simpler and needs no file access, but the step that matters most then says nothing.
- **A summary picture by machine.** It shows what goes where, but it replaces steps with a digest. The person wants what every step will do.
- **A second dialog for an irreversible step.** A reader who presses Allow on anything presses it twice. The named button says the loss at the one press.
- **Ask the agent to write shorter commands.** It depends on the agent. The card must work for any command.
- **Hide the raw command behind the analysis entirely.** Rejected: the person approves bytes, not a summary.

## Proposed answers

- **One press, also for a step that cannot be undone.** No second tap. The risk line, the red step headings and the named button carry the warning.
- **No button that asks a model to explain.**
- **Scripts are read** as described above, and an approval is void when a read file changes.

## Decided

- **A chat's YOLO should cover the background chats it creates.** A separate change does that, not this RFC. The "Why asked" sentence therefore states only the mode of the chat that asks, and never says that another chat's YOLO cannot reach it.
