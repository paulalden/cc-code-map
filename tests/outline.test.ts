import { expect, test } from 'claude-code/testing'

import { languageOf, outline } from '../hooks/outline'

// Run with `claude plugin test .` from the repo's root.
//
// The outline on its own: no engine, as it is pure.

// Each definition outlined: its name, its kind, where it starts and ends.
const shape = (path: string, text: string) => {
  const language = languageOf(path, text)

  return language === undefined
    ? undefined
    : outline(text, language).map(({ name, kind, line, end }) => [name, kind, line, end])
}

test('a language is known by its extension, its name, or its first line', async () => {
  expect(languageOf('/w/lib/order.RB')).toBeDefined()
  expect(languageOf('/w/Rakefile')).toBeDefined()
  expect(languageOf('/w/bin/run', '#!/usr/bin/env ruby\nputs 1\n')).toBe(languageOf('/w/a.rb'))
  expect(languageOf('/w/bin/run', '#!/bin/bash -e\necho\n')).toBe(languageOf('/w/a.sh'))
  expect(languageOf('/w/bin/run', 'no first line to go by\n')).toBeUndefined()
  expect(languageOf('/w/notes.txt')).toBeUndefined()
  // A dot first is a hidden file, not an extension.
  expect(languageOf('/w/.rb')).toBeUndefined()
})

test('Ruby: methods are held by their class, a class method by a dot', async () => {
  const text = ['class Order', '  def total', '    1', '  end', '', '  def self.build', '  end', 'end', ''].join('\n')

  expect(shape('/w/order.rb', text)).toEqual([
    ['Order', 'holder', 1, 8],
    ['Order#total', 'member', 2, 4],
    ['Order.build', 'member', 6, 7],
  ])
})

test('JavaScript: a class method and a function at the top', async () => {
  const text = ['class Cart {', '  add(item) {', '    return item', '  }', '}', '', 'function total() {', '}', ''].join('\n')

  expect(shape('/w/cart.js', text)).toEqual([
    ['Cart', 'holder', 1, 5],
    ['Cart.add', 'member', 2, 4],
    ['total', 'member', 7, 8],
  ])
})

test('two of one name in a file stay apart by key', async () => {
  const text = ['def a', 'end', '', 'def a', 'end', ''].join('\n')
  const language = languageOf('/w/a.rb')!
  const keys = outline(text, language).map(one => one.key)

  expect(new Set(keys).size).toBe(2)
})

test('a line too long to match quickly is skipped, and a file too long is not outlined', async () => {
  const long = `def ${'a'.repeat(500)}\nend\n`

  expect(shape('/w/a.rb', long)).toEqual([])
  expect(shape('/w/a.rb', `def a\nend\n${'x\n'.repeat(20_001)}`)).toEqual([])
})
