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

///|
test "pattern let-bindings and text.cut/drop_end/str.len lower cleanly" {
  let src =
    #|let pair := (
    #|  | mk (u32, str)
    #|)
    #|let main :=
    #|  | () -> (
    #|    let mk (n, s) := mk (str.len "hi", "a\r\n");
    #|    let (a, b) := match text.cut "\n" s with
    #|      | some p -> p
    #|      | none -> ("", "");
    #|    let _ := text.drop_end "\r" a;
    #|    println "${n}:${b}"
    #|  )
  let code = @lmoon.transpile(src)
  assert_true(code.contains("let V_mk((v_n, v_s)) = V_mk("))
  assert_true(code.contains("let (v_a, v_b) = match lm_text_cut("))
  assert_true(code.contains("lm_text_drop_end("))
  assert_true(code.contains("fn lm_text_cut("))
  assert_true(code.contains("fn lm_text_drop_end("))
}

///|
test "i32 and decide_bool lower to Int and Bool identity" {
  let src =
    #|let eq_neg : u8 -> i32 -> bool :=
    #|  | b x -> decide_bool (i32 b - 48 = 0 - x)
  let code = @lmoon.transpile(src)
  assert_true(code.contains("fn v_eq_neg(a0 : UInt, a1 : Int) -> Bool"))
  assert_true(code.contains("(((v_b : UInt).reinterpret_as_int() - 48) == (0 - v_x))"))
}

///|
test "erased arena/box, vec, and builder/utf8.fold lower cleanly" {
  let src =
    #|let count : box u32 -> u32 :=
    #|  | x -> x
    #|let step : builder -> u32 -> builder :=
    #|  | b c -> (
    #|    let out := mut b;
    #|    builder.add_char c out;
    #|    out
    #|  )
    #|let main :=
    #|  | () ->
    #|    let scratch := arena 4
    #|    let v : vec u8 := mut (vec.empty_in scratch ())
    #|    let _ := match vec.push 65 v with
    #|      | ok _ -> ()
    #|      | err _ -> fail (oom ())
    #|    let b := utf8.fold step (builder.empty_in scratch) "a"
    #|    let _ := builder.text (ref b)
    #|    with alloc scratch
    #|      count (box 2)
  let code = @lmoon.transpile(src)
  assert_true(code.contains("fn v_count(a0 : UInt) -> UInt"))
  assert_true(code.contains("let v_v : Array[UInt] = []"))
  assert_true(code.contains("lm_vec_push(65U, v_v)"))
  assert_true(code.contains("abort(\"oom\")"))
  assert_true(code.contains("lm_utf8_fold(v_step, StringBuilder::new(), \"a\")"))
  assert_true(code.contains("v_count(2U)"))
}

///|
test "multiline strings, string patterns, and text/utf8 helpers lower cleanly" {
  let src =
    #|let input := """
    #|  hi
    #|  """
    #|let check : bool -> str -> bool :=
    #|  | acc row -> match utf8.next row with
    #|    | some (_, "") -> acc
    #|    | _ -> slice.all (| (b : u8) -> b <= 126) (str.bytes row)
    #|let main :=
    #|  | () -> (
    #|    let clean := text.replace "\r" "" input;
    #|    let _ := text.starts "h" clean;
    #|    let _ := text.drop_start "h" clean;
    #|    let _ := str.get 0 clean;
    #|    text.lines check true clean
    #|  )
  let code = @lmoon.transpile(src)
  assert_true(code.contains("let v_input : String = \"hi\\n\""))
  assert_true(code.contains("Some((_, \"\")) => v_acc"))
  assert_true(code.contains(".replace_all(old=\"\\r\", new=\"\")"))
  assert_true(code.contains("lm_utf8_next("))
  assert_true(code.contains("lm_text_drop_start("))
  assert_true(code.contains("lm_text_lines("))
  assert_true(@lmoon.transpile("let s := \"\"\"\n  unterminated").has_prefix("ERROR "))
}

///|
test "parenthesized attempt, forward records, mutable fields, and chained access lower cleanly" {
  let src =
    #|let main :=
    #|  | () -> match with (attempt string) (run ()) with
    #|    | ok _ -> ()
    #|    | err _ -> ()
    #|let run : () -> () / fail string :=
    #|  | () -> (
    #|    let b := mut (box_rec (items := [item (val := 1,)],));
    #|    b.items[0].val := 2;
    #|    let _ := text.equal "a" "a";
    #|    ()
    #|  )
    #|let item := (val : u32,)
    #|let box_rec := (items : vec item,)
  let code = @lmoon.transpile(src)
  assert_true(code.contains("mut f_val : UInt"))
  assert_true(code.contains("Ty_box_rec::{ f_items: [Ty_item::{ f_val: 1U }] }"))
  assert_true(code.contains("v_b.f_items[(0U : UInt).reinterpret_as_int()].f_val = 2U"))
  assert_true(code.contains("(\"a\" == \"a\")"))
  assert_true(code.contains("(try { Ok(v_run(())) } catch { LmFailure(msg) => Err(msg) })"))
}
