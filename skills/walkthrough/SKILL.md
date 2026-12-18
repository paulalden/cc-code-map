---
name: walkthrough
description: Walk through one piece of the code Claude changed this session, a step at a time in the order it runs, with each step's code and notes on it in the code map pane.
argument-hint: "[work to walk, as a repository's name]"
disable-model-invocation: true
---

Walk me through one piece of the code you changed this session, a step at
a time, so I understand what was written and how it fits together. I read
each step in the code map pane: its code, and your notes on it above the
code.

1. Walk one piece of work: the map below is of the repository I named
   after /walkthrough, or else of the one changed last. If it holds more
   than one feature or fix, walk the one changed last.
2. Plan the route: at most 8 steps, then "Try it". Follow the order the
   code runs, from where it is entered (a command, a hook, a route, a key)
   through what it calls. Each step is a class or method, or a file, as the
   code map below lists it. Take the ones that matter; leave tests, docs
   and small changes out. Give each step a title of a few words.
3. Call the walkthrough tool with the whole route as `steps`, `step: 1`,
   the `lines` that matter, as numbered in the file now, and the step's
   `notes`. The diffs below show the code.
4. The notes are four lines, each under 120 characters, in plain words,
   with no code quoted:
   - "Does: " what it does now.
   - "Why: " why it changed.
   - "Look at: " the lines that matter, and what to see in them.
   - "Connects: " what calls it, and what it calls.
5. Say nothing in the chat: the pane shows it. Then stop and wait. When I
   say next, or press n in the pane, call the tool with the next `step`,
   its `lines` and its `notes`; when I ask for another, as back or step 3,
   that one. If I ask a question, answer it briefly in the chat, then wait
   again.
6. If the tool refuses a call, it says why: put it right and call again,
   in the same turn.
7. At "Try it", the notes are "Run: " the command to run or the key to
   press, and "See: " what I should see.
8. When I move on to other work, call the tool with `end: true`.

With no walkthrough tool, walk through the same way in the chat alone: for
each step, its name and the four lines, then wait.
