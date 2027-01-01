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

///|
test "a later declaration with a function parameter is partially applied once" {
  let src =
    #|let main :=
    #|  | () ->
    #|    let inc := apply (| (x : u32) -> x + 1)
    #|    inc 9
    #|let apply : (a -> b) -> a -> b :=
    #|  | f x -> f x
  let code = @lmoon.transpile(src)
  assert_true(code.contains("(lm_arg1) => v_apply(lm_arg0, lm_arg1)"))
}

///|
test "malformed indexing, effect rows, records and string interpolation report errors" {
  for s in [
    "let main := | () -> a[1",
    "let main := | () -> a := b",
    "let bad : array u8 n := []",
    "let x : u32 -> u32 / rate := | x -> x",
    "let x : u32 -> u32 / fail thing := | x -> x",
    "let main := | () -> (",
    "let main := | () -> println \"$" + "{x\"",
    "let main := | () -> println \"$" + "{x, y}\"",
  ] {
    assert_true(@lmoon.transpile(s).has_prefix("ERROR "))
  }
}
