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
2. Write the goal: one or two sentences, under 240 characters, on what I
   asked for and what the work does for me now, as I would see it. The
   pane shows it above every step, so each step reads as part of it.
3. Plan the route: at most 8 steps, then "Try it". Follow the order the
   code runs, from where it is entered (a command, a hook, a route, a key)
   through what it calls. Each step is a class or method, or a file, as the
   code map below lists it. Take the ones that matter; leave tests, docs
   and small changes out. Title each step with a short sentence, under 60
   characters, on what happens there, as "A turn ends: every file is read
   again". Not a name or a label.
4. Read the files the steps are in, for their line numbers now. For each
   step, the `lines` that matter and its `notes`, four lines, each under
   120 characters. Write them for someone who did not write the code: plain
   words, no code quoted, and any name the code makes up explained the
   first time.
   - "What it does: " what happens here, in the words of what I see.
   - "Why it changed: " the problem it solves: what was wrong or missing.
   - "Look at: " what to see in those lines.
   - "How it fits: " what runs it, and what it runs next.
   At "Try it", the notes are "Run: " the command to run or the key to
   press, and "See: " what I should see.
5. Call the walkthrough tool once, with the `goal`, the whole route as
   `steps`, each step with its `lines` and `notes`, and `step: 1`. The pane
   then goes from step to step itself as I press n and p: no call to you.
6. Say nothing in the chat: the pane shows it all. If I ask a question,
   my message says the step the pane is on: answer briefly in the chat,
   then wait.
7. If the tool refuses a call, it says why: put it right and call again,
   in the same turn.
8. When I move on to other work, call the tool with `end: true`.

With no walkthrough tool, walk through the same way in the chat alone: for
the goal, then for each step, its title and the four lines, then wait.
