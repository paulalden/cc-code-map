---
name: walkthrough
description: Walk through the code Claude changed this session one step at a time, in the order it runs, with the code map pane showing each step's code.
disable-model-invocation: true
---

Walk me through the code you changed this session, one step at a time, so I
understand what was written and how it fits together. The code map pane
shows each step's code beside the list, so I read it there.

1. Plan the route: the order the code runs, from where it is entered (a
   command, a hook, a route, a key) through what it calls. Each step is a
   file, or a class or method in one, as the code map below lists it. Put
   tests, docs and small changes in steps of their own, after the code they
   serve. The last step is titled "Try it" and has no file.
2. Call the walkthrough tool with the whole route as `steps`, and `step: 1`.
   Give each step a title of a few words.
3. For each step, call the tool with its `step` and the `lines` that
   matter, as numbered in the file now. Then say four short lines, and
   nothing else:
   - Does: what it does now.
   - Why: why it changed.
   - Look at: the lines that matter, and what to see in them.
   - Connects: what calls it, and what it calls.
4. Don't quote the code: the pane shows it. Use plain words.
5. Then stop and wait. When I say next, or press n in the pane, show the
   next step. If I ask a question, answer it briefly, then wait again.
6. At "Try it": the command to run or the key to press, and what I should
   see.
7. When I move on to other work, call the tool with `end: true`.

With no walkthrough tool, walk through the same way in the chat alone.
