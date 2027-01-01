///|
test "retain clause positions and skip comments outside literals" {
  let ts = lex("let a := \"//\" // b\n  | n -> n")
  assert_eq(ts[3].text, "\"//\"")
  assert_eq(ts[4].line, 2)
  assert_eq(ts[4].col, 3)
  assert_eq(ts[6].text, "->")
}
