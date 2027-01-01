///|
test "arithmetic binds more tightly than comparison" {
  let code = @lmoon.transpile("let twice : u32 -> bool :=\n  | n -> n * 2 + 3 = 9")
  assert_true(code.contains("(((v_n * 2U) + 3U) == 9U)"))
}

///|
test "reject incomplete syntax and unsupported constructs" {
  for source in ["", "let env.core.(", "let x := new", "let main := | () -> mut 2", "let a : str := \"x", "let main := | () -> match x with", "let f : u32 -> u32 := | x -> (x", "let 1 := 0"] {
    assert_true(@lmoon.transpile(source).has_prefix("ERROR "))
  }
}
