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

// Each language the map reads: what holds what, and where each ends.
const OUTLINED: [string, string, string[], unknown[]][] = [
  [
    'Python: methods by indent, async ones too',
    '/w/a.py',
    ['class Order:', '    def total(self):', '        return 1', '', '    async def fetch(self):', '        pass', '', 'def top():', '    pass', ''],
    [['Order', 'holder', 1, 7], ['Order.total', 'member', 2, 3], ['Order.fetch', 'member', 5, 6], ['top', 'member', 8, 9]],
  ],
  [
    'Lua: a local function, and one given to a table',
    '/w/a.lua',
    ['local function add(a)', '  return a', 'end', '', 'M.total = function(x)', '  return x', 'end', ''],
    [['add', 'member', 1, 3], ['M.total', 'member', 5, 7]],
  ],
  [
    'Shell: a function by its keyword, and by its brackets',
    '/w/a.sh',
    ['function build {', '  echo', '}', '', 'clean() {', '  rm x', '}', ''],
    [['build', 'member', 1, 3], ['clean', 'member', 5, 7]],
  ],
  [
    'Go: a struct, a method with a receiver, and a function',
    '/w/a.go',
    ['type Order struct {', '  n int', '}', '', 'func (o *Order) Total() int {', '  return 1', '}', '', 'func main() {', '}', ''],
    [['Order', 'holder', 1, 3], ['Total', 'member', 5, 7], ['main', 'member', 9, 10]],
  ],
  [
    'Rust: a struct, a trait implemented for it holding its fn, and an async fn',
    '/w/a.rs',
    ['pub struct Order {', '    n: u32,', '}', '', 'impl Display for Order {', '    fn fmt(&self) {', '    }', '}', '', 'pub async fn run() {', '}', ''],
    [['Order', 'holder', 1, 3], ['Order', 'holder', 5, 8], ['Order::fmt', 'member', 6, 7], ['run', 'member', 10, 11]],
  ],
]

for (const [what, path, lines, expected] of OUTLINED) {
  test(what, async () => {
    expect(shape(path, lines.join('\n'))).toEqual(expected)
  })
}

test('Perl: a package and a sub are both found', async () => {
  const names = shape('/w/a.pl', ['package Order;', '', 'sub total {', '  1;', '}', ''].join('\n'))?.map(one => one[0])

  expect(names).toEqual(['Order', 'total'])
})
