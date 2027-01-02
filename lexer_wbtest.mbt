///|
test "retain clause positions and skip comments outside literals" {
  let ts = lex("let a := \"//\" // b\n  | n -> n")
  assert_eq(ts[3].text, "\"//\"")
  assert_eq(ts[4].line, 2)
  assert_eq(ts[4].col, 3)
  assert_eq(ts[6].text, "->")
}

///|
test "lex dedented multiline strings and escape inner quotes" {
  let src = "let s := \"\"\"\n  a \"b\"\n\n  c\n  \"\"\"\nlet x := 1"
  let ts = lex(src)
  assert_eq(ts[3].text, "\"a \\\"b\\\"\\n\\nc\\n\"")
  assert_eq(ts[4].text, "let")
  assert_eq(ts[4].line, 6)
}
