///|
fn precedence(s : String) -> Int {
  match s {
    "∨" | "||" => 1
    "∧" | "&&" => 2
    "=" | "==" | "!=" | "≠" | "<" | ">" | "≤" | "≥" | "<=" | ">=" => 3
    "|" => 4
    "^" => 5
    "&" => 6
    "<<" | ">>" => 7
    "+" | "-" => 8
    "*" | "/" | "%" => 9
    _ => -1
  }
}

///|
fn Parser::expr(p : Parser, min_prec : Int) -> String raise Syntax {
  let mut lhs = p.atom()
  let args = p.arguments()
  if args.length() > 0 { lhs = p.call(lhs, args) }
  while p.peek().line == p.tokens[p.pos - 1].line {
    let prec = precedence(p.peek().text)
    if prec < min_prec { break }
    let op = match p.take() {
      "=" => "=="
      "≤" => "<="
      "≥" => ">="
      "≠" => "!="
      "∧" => "&&"
      "∨" => "||"
      other => other
    }
    let rhs = p.expr(prec + 1)
    let left = if p.uses_i32 && lhs.length() > 0 && digit(lhs[0].to_int()) && p.uint_vars.contains(rhs) {
      lhs + "U"
    } else {
      lhs
    }
    let right = if op == "<<" || op == ">>" { "(" + rhs + " : UInt).reinterpret_as_int()" } else { rhs }
    lhs = "(" + left + " " + op + " " + right + ")"
  }
  if min_prec == 0 {
    while p.eat("|>") {
      let f = p.atom()
      let piped = p.arguments()
      piped.push(lhs)
      lhs = p.call(f, piped)
    }
    if p.eat(":=") {
      if !lhs.has_suffix("]") && !lhs.contains(".f_") {
        fail(p.peek(), "expected indexed or field assignment")
      }
      return lhs + " = " + p.expr(0)
    }
  }
  lhs
}

///|
fn Parser::arguments(p : Parser) -> Array[String] raise Syntax {
  let args = []
  while p.peek().line == p.tokens[p.pos - 1].line {
    let s = p.peek().text
    if s == "with" || s == "when" || s == "let" { break }
    if !(s == "(" || s == "[" || s[0] == 34 || letter(s[0].to_int()) || digit(s[0].to_int())) { break }
    args.push(p.atom())
  }
  args
}

///|
fn Parser::call(p : Parser, f : String, args : Array[String]) -> String raise Syntax {
  let a = args[0]
  let call = "(" + args.join(", ") + ")"
  match (f, args.length()) {
    ("v_println", 1) => "println" + call
    ("v_print", 1) => {
      p.helpers["print"] = true
      "lm_print" + call
    }
    ("v_fail", 1) if a == "\"oom\"" => "abort(\"oom\")"
    ("v_fail", 1) => {
      p.helpers["failure"] = true
      "raise LmFailure(" + a + ")"
    }
    ("v_oom", 1) => "\"oom\""
    ("v_box", 1) => a
    ("v_ok", 1) => "Ok" + call
    ("v_err", 1) => "Err" + call
    ("v_some", 1) => "Some" + call
    ("v_u32", 1) => "(" + a + " : UInt)"
    ("v_i32", 1) => "(" + a + " : UInt).reinterpret_as_int()"
    ("v_decide_bool", 1) | ("string.view", 1) | ("v_comptime", 1) => a
    ("v_u16", 1) => "(" + a + " & 65535U)"
    ("v_u8", 1) => "(" + a + " & 255U)"
    ("v_div", 2) => "(" + a + " / " + args[1] + ")"
    ("v_mod", 2) => "(" + a + " % " + args[1] + ")"
    ("slice.get", 2) => args[1] + ".get((" + a + " : UInt).reinterpret_as_int())"
    ("slice.len", 1) => a + ".length().reinterpret_as_uint()"
    ("slice.each", 2) => "{ let lm_each = " + a + "; for lm_x in " + args[1] + " { lm_each(lm_x) } }"
    ("hex.digit", 2) => {
      p.helpers["digit"] = true
      "lm_digit" + call
    }
    ("slice.count", 2) => args[1] + ".filter(" + a + ").length().reinterpret_as_uint()"
    ("slice.all", 2) => args[1] + ".iter().all(" + a + ")"
    ("vec.empty_in", 2) => "[]"
    ("vec.view", 1) => a
    ("vec.len", 1) => a + ".length().reinterpret_as_uint()"
    ("vec.pop", 1) => a + ".pop()"
    ("vec.push", 2) => {
      p.helpers["vec_push"] = true
      "lm_vec_push" + call
    }
    ("builder.empty_in", 1) => "StringBuilder::new()"
    ("builder.text", 1) => a + ".to_string()"
    ("builder.add_char", 2) => args[1] + ".write_char((" + a + " : UInt).reinterpret_as_int().unsafe_to_char())"
    ("utf8.fold", 3) => {
      p.helpers["utf8_fold"] = true
      "lm_utf8_fold" + call
    }
    ("utf8.next", 1) => {
      p.helpers["utf8_next"] = true
      "lm_utf8_next" + call
    }
    ("str.len", 1) => {
      p.helpers["bytes"] = true
      "lm_bytes(" + a + ").length().reinterpret_as_uint()"
    }
    ("str.get", 2) => {
      p.helpers["bytes"] = true
      "lm_bytes(" + args[1] + ").get((" + a + " : UInt).reinterpret_as_int())"
    }
    ("text.replace", 3) => args[2] + ".replace_all(old=" + a + ", new=" + args[1] + ")"
    ("text.equal", 2) => "(" + a + " == " + args[1] + ")"
    ("text.starts", 2) => args[1] + ".has_prefix(" + a + ")"
    ("text.drop_start", 2) => {
      p.helpers["text_drop_start"] = true
      "lm_text_drop_start" + call
    }
    ("text.lines", 3) => {
      p.helpers["text_lines"] = true
      "lm_text_lines" + call
    }
    ("text.cut", 2) => {
      p.helpers["text_cut"] = true
      "lm_text_cut" + call
    }
    ("text.drop_end", 2) => {
      p.helpers["text_drop_end"] = true
      "lm_text_drop_end" + call
    }
    ("str.bytes", 1) => {
      p.helpers["bytes"] = true
      "lm_bytes" + call
    }
    ("str.slice", 3) => {
      p.helpers["slice"] = true
      p.helpers["bytes"] = true
      p.helpers["decode"] = true
      "lm_slice" + call
    }
    ("str.from_utf8", 1) => {
      p.helpers["decode"] = true
      "lm_decode" + call
    }
    ("hex.encode", 2) if a == "true" => {
      p.helpers["hex"] = true
      "lm_hex(" + args[1] + ")"
    }
    _ if f.has_prefix("v_") || f.has_prefix("V_") => match p.arities.get(f) {
      Some(n) if n > args.length() => partial(f, args, n)
      _ => f + call
    }
    _ => raise Invalid("\{p.peek().line}:\{p.peek().col}: unsupported application " + f)
  }
}

///|
fn Parser::atom(p : Parser) -> String raise Syntax {
  let start = p.peek()
  let mut x = match p.take() {
    "(" => {
      if p.eat(")") { return "()" }
      if p.eat("|") {
        p.need("(")
        let name = p.ident()
        p.need(":")
        let ty = p.ty()
        p.need(")")
        p.need("->")
        let body = p.expr(0)
        p.need(")")
        return "(v_" + name + " : " + ty + ") => " + body
      }
      if p.peek().text == ".." || (p.pos + 1 < p.tokens.length() && p.tokens[p.pos + 1].text == ":=") {
        let fields = []
        while !p.eat(")") {
          if p.eat("..") {
            fields.push(".." + p.atom())
          } else {
            let key = p.ident()
            p.need(":=")
            fields.push("f_" + key + ": " + p.expr(0))
          }
          if p.eat(")") { break }
          p.need(",")
        }
        return "{ " + fields.join(", ") + " }"
      }
      let parts = []
      let mut tuple = false
      while true {
        let part = if p.eat("let") { p.binding() } else { p.expr(0) }
        parts.push(part)
        if p.eat(")") { break }
        if parts.length() == 1 { tuple = p.peek().text == "," }
        p.need(if tuple { "," } else { ";" })
      }
      if parts.length() == 1 { parts[0] } else if tuple {
        "(" + parts.join(", ") + ")"
      } else {
        "{ " + parts.join(";\n  ") + " }"
      }
    }
    "[" => {
      let parts = []
      if !p.eat("]") {
        parts.push(p.expr(0))
        while p.eat(",") { parts.push(p.expr(0)) }
        p.need("]")
      }
      "[" + parts.join(", ") + "]"
    }
    "match" => {
      let value = p.expr(0)
      p.need("with")
      "match " + value + " " + p.clauses(1, [])
    }
    "true" => "true"
    "false" => "false"
    "none" => "None"
    "mut" => {
      let t = p.peek().text
      if !(t == "[" || t == "(" || letter(t[0].to_int())) {
        fail(p.peek(), "expected mutable value")
      }
      p.atom()
    }
    "ref" => p.atom()
    "arena" => {
      ignore(p.atom())
      "()"
    }
    "with" => {
      if p.eat("alloc") {
        ignore(p.atom())
        p.steps(start.col)
      } else {
        let grouped = p.eat("(")
        p.need("attempt")
        p.need("string")
        if grouped { p.need(")") }
        p.helpers["failure"] = true
        "(try { Ok(" + p.expr(0) + ") } catch { LmFailure(msg) => Err(msg) })"
      }
    }
    "spawn" | "new" => raise Invalid("\{start.line}:\{start.col}: unsupported \{start.text}")
    s if s[0] == 34 => p.literal(s)
    s if digit(s[0].to_int()) => if p.uses_i32 { s } else { s + "U" }
    s if letter(s[0].to_int()) => {
      if p.eat(".") {
        let field = p.ident()
        match s {
          "hex" if field == "upper" => "true"
          "hex" if field == "lower" => "false"
          "slice" | "str" | "string" | "hex" | "vec" | "text" | "builder" | "utf8" => s + "." + field
          _ => "v_" + s + ".f_" + field
        }
      } else if p.records.contains(s) && p.peek().text == "(" {
        "Ty_" + s + "::" + p.atom()
      } else if p.constructors.contains(s) {
        "V_" + s
      } else { "v_" + s }
    }
    _ => raise Invalid("\{start.line}:\{start.col}: unexpected token \{start.text}")
  }
  while p.peek().line == p.tokens[p.pos - 1].line &&
        p.peek().col == p.tokens[p.pos - 1].col + p.tokens[p.pos - 1].text.length() {
    if p.eat("[") {
      let lo = "(" + p.expr(0) + " : UInt).reinterpret_as_int()"
      if p.eat("..") {
        let hi = "(" + p.expr(0) + " : UInt).reinterpret_as_int()"
        x = x + "[" + lo + ":" + hi + "].to_array()"
      } else { x = x + "[" + lo + "]" }
      p.need("]")
    } else if p.eat(".") {
      x = x + ".f_" + p.ident()
    } else {
      break
    }
  }
  x
}

///|
fn Parser::literal(p : Parser, s : String) -> String raise Syntax {
  let buf = StringBuilder()
  let mut last = 0
  let mut i = 1
  while i + 1 < s.length() {
    if s[i] == 92 { i += 2; continue }
    if s[i] == 36 && s[i + 1] == 123 {
      buf.write_stringview(s[last:i])
      let begin = i + 2
      i = begin
      while i < s.length() && s[i] != 125 { i += 1 }
      if i >= s.length() { fail(p.peek(), "unclosed interpolation") }
      let sub = { ..p, tokens: lex(s[begin:i].to_owned()), pos: 0 }
      buf.write_string("\\{" + sub.expr(0) + "}")
      if sub.peek().text != "<eof>" { fail(sub.peek(), "invalid interpolation") }
      last = i + 1
    }
    i += 1
  }
  buf.write_stringview(s[last:])
  buf.to_string()
}
