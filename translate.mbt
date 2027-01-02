///| Returns a diagnostic without partial output on syntax errors.
pub fn translate(source : String) -> Result[String, String] {
  try {
    let tokens = lex(source)
    let mut uses_i32 = false
    for t in tokens {
      if t.text == "i32" {
        uses_i32 = true
        break
      }
    }
    let p : Parser = { tokens, arities: signatures(tokens), pos: 0, generic: [], records: record_names(tokens), mut_fields: mutated_fields(tokens), constructors: {}, helpers: {}, uses_i32, uint_vars: {} }
    let decls = []
    while p.peek().text != "<eof>" {
      let code = p.decl()
      if code != "" { decls.push(code) }
    }
    if decls.is_empty() { fail(p.peek(), "expected declaration") }
    Ok(runtime(p.helpers) + decls.join("\n\n") + "\n")
  } catch {
    Invalid(msg) => Err(msg)
  }
}

///| JavaScript boundary. MoonBit callers should use translate.
pub fn transpile(source : String) -> String {
  match translate(source) {
    Ok(code) => code
    Err(msg) => "ERROR " + msg
  }
}

///|
fn runtime(helpers : Map[String, Bool]) -> String {
  let buf = StringBuilder()
  if helpers.contains("digit") {
    buf.write_string((
      #|fn lm_digit(upper : Bool, n : UInt) -> String {
      #|  let digits = if upper { "0123456789ABCDEF" } else { "0123456789abcdef" }
      #|  let i = n.reinterpret_as_int()
      #|  digits[i:i + 1].to_owned()
      #|}
      #|
      #|
    ))
  }
  if helpers.contains("failure") {
    buf.write_string("suberror LmFailure { LmFailure(String) }\n\n")
  }
  if helpers.contains("print") {
    buf.write_string((
      #|extern "js" fn lm_print(s : String) -> Unit =
      #|  #| s => { process.stdout.write(s) }
      #|
      #|
    ))
  }
  if helpers.contains("bytes") {
    buf.write_string((
      #|extern "js" fn lm_encoded(s : String) -> String =
      #|  #| s => Buffer.from(s, "utf8").toString("latin1")
      #|
      #|fn lm_bytes(s : String) -> Array[UInt] {
      #|  lm_encoded(s).to_array().map(c => c.to_int().reinterpret_as_uint())
      #|}
      #|
      #|
    ))
  }
  if helpers.contains("decode") || helpers.contains("hex") {
    buf.write_string((
      #|fn lm_binary(xs : Array[UInt]) -> String {
      #|  let b = StringBuilder()
      #|  for x in xs { b.write_char(x.reinterpret_as_int().unsafe_to_char()) }
      #|  b.to_string()
      #|}
      #|
      #|
    ))
  }
  if helpers.contains("decode") {
    buf.write_string((
      #|extern "js" fn lm_utf8(s : String) -> String =
      #|  #| s => Buffer.from(s, "latin1").toString("utf8")
      #|
      #|extern "js" fn lm_valid(s : String) -> Bool =
      #|  #| s => { const b = Buffer.from(s, "latin1"); return b.equals(Buffer.from(b.toString("utf8"))) }
      #|
      #|fn lm_decode(xs : Array[UInt]) -> Result[String, Unit] {
      #|  let s = lm_binary(xs)
      #|  if lm_valid(s) { Ok(lm_utf8(s)) } else { Err(()) }
      #|}
      #|
      #|
    ))
  }
  if helpers.contains("slice") {
    buf.write_string((
      #|fn lm_slice(a : UInt, b : UInt, text : String) -> Result[String, Unit] {
      #|  let xs = lm_bytes(text)
      #|  if a > b || b > xs.length().reinterpret_as_uint() { return Err(()) }
      #|  lm_decode(xs[a.reinterpret_as_int():b.reinterpret_as_int()].to_array())
      #|}
      #|
      #|
    ))
  }
  if helpers.contains("vec_push") {
    buf.write_string((
      #|fn[T] lm_vec_push(x : T, xs : Array[T]) -> Result[Unit, Unit] {
      #|  xs.push(x)
      #|  Ok(())
      #|}
      #|
      #|
    ))
  }
  if helpers.contains("utf8_fold") {
    buf.write_string((
      #|fn[T] lm_utf8_fold(f : (T, UInt) -> T, init : T, s : String) -> T {
      #|  let mut acc = init
      #|  for c in s {
      #|    acc = f(acc, c.to_int().reinterpret_as_uint())
      #|  }
      #|  acc
      #|}
      #|
      #|
    ))
  }
  if helpers.contains("utf8_next") {
    buf.write_string((
      #|fn lm_utf8_next(s : String) -> (UInt, String)? {
      #|  for c in s {
      #|    let step = if c.to_int() > 0xFFFF { 2 } else { 1 }
      #|    return Some((c.to_int().reinterpret_as_uint(), s[step:].to_owned()))
      #|  }
      #|  None
      #|}
      #|
      #|
    ))
  }
  if helpers.contains("text_drop_start") {
    buf.write_string((
      #|fn lm_text_drop_start(prefix : String, s : String) -> String? {
      #|  if s.has_prefix(prefix) {
      #|    Some(s[prefix.length():].to_owned())
      #|  } else {
      #|    None
      #|  }
      #|}
      #|
      #|
    ))
  }
  if helpers.contains("text_lines") {
    buf.write_string((
      #|fn[T] lm_text_lines(f : (T, String) -> T, init : T, s : String) -> T {
      #|  let mut acc = init
      #|  for part in s.split("\n") {
      #|    acc = f(acc, part.to_string())
      #|  }
      #|  acc
      #|}
      #|
      #|
    ))
  }
  if helpers.contains("text_cut") {
    buf.write_string((
      #|fn lm_text_cut(sep : String, s : String) -> (String, String)? {
      #|  match s.find(sep) {
      #|    Some(i) => Some((s[0:i].to_owned(), s[i + sep.length():].to_owned()))
      #|    None => None
      #|  }
      #|}
      #|
      #|
    ))
  }
  if helpers.contains("text_drop_end") {
    buf.write_string((
      #|fn lm_text_drop_end(suffix : String, s : String) -> String? {
      #|  if s.has_suffix(suffix) {
      #|    Some(s[0:s.length() - suffix.length()].to_owned())
      #|  } else {
      #|    None
      #|  }
      #|}
      #|
      #|
    ))
  }
  if helpers.contains("hex") {
    buf.write_string((
      #|extern "js" fn lm_upper(s : String) -> String =
      #|  #| s => Buffer.from(s, "latin1").toString("hex").toUpperCase()
      #|
      #|fn lm_hex(xs : Array[UInt]) -> String { lm_upper(lm_binary(xs)) }
      #|
      #|
    ))
  }
  buf.to_string()
}
