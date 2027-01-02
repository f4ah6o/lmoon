///|
priv struct Parser {
  tokens : Array[Token]
  mut pos : Int
  arities : Map[String, Int]
  generic : Array[String]
  records : Map[String, Bool]
  mut_fields : Map[String, Bool]
  constructors : Map[String, Bool]
  helpers : Map[String, Bool]
  uses_i32 : Bool
  uint_vars : Map[String, Bool]
}

///|
fn Parser::peek(p : Parser) -> Token {
  p.tokens[p.pos]
}

///|
fn Parser::take(p : Parser) -> String raise Syntax {
  let t = p.peek()
  if t.text == "<eof>" { fail(t, "unexpected end of input") }
  p.pos += 1
  t.text
}

///|
fn Parser::eat(p : Parser, s : String) -> Bool {
  if p.peek().text == s {
    p.pos += 1
    true
  } else {
    false
  }
}

///|
fn Parser::need(p : Parser, s : String) -> Unit raise Syntax {
  if !p.eat(s) { fail(p.peek(), "expected \{s}") }
}

///|
fn Parser::ident(p : Parser) -> String raise Syntax {
  if !letter(p.peek().text[0].to_int()) { fail(p.peek(), "expected identifier") }
  p.take()
}

///|
fn Parser::ty(p : Parser) -> String raise Syntax {
  let t = p.peek()
  match p.take() {
    "str" | "string" => "String"
    "i32" => "Int"
    "u32" | "u16" | "u8" => "UInt"
    "bytes" => "Array[UInt]"
    "bool" => "Bool"
    "hex" => {
      p.need(".")
      p.need("letters")
      "Bool"
    }
    "ref" | "mut" | "box" => p.ty()
    "vec" => "Array[" + p.ty() + "]"
    "builder" => "StringBuilder"
    "arena" => "Unit"
    "result" => {
      let ok = p.ty()
      "Result[" + ok + ", " + p.ty() + "]"
    }
    "slice" => "Array[" + p.ty() + "]"
    "array" => {
      let elem = p.ty()
      if !digit(p.peek().text[0].to_int()) { fail(p.peek(), "expected array length") }
      ignore(p.take())
      "Array[" + elem + "]"
    }
    "option" => p.ty() + "?"
    "(" => {
      if p.eat(")") { return "Unit" }
      let fields = [p.ty()]
      if p.eat("->") {
        let out = p.ty()
        p.need(")")
        return "(" + fields[0] + ") -> " + out
      }
      while p.eat(",") { fields.push(p.ty()) }
      p.need(")")
      if fields.length() == 1 { fields[0] } else { "(" + fields.join(", ") + ")" }
    }
    "future" => raise Invalid("\{t.line}:\{t.col}: unsupported type \{t.text}")
    s if s.length() == 1 && letter(s[0].to_int()) && !p.records.contains(s) => {
      let generic = "T_" + s
      if !p.generic.contains(generic) { p.generic.push(generic) }
      generic
    }
    s if letter(s[0].to_int()) => "Ty_" + s
    _ => raise Invalid("\{t.line}:\{t.col}: invalid type")
  }
}

///|
fn Parser::adt(p : Parser, name : String) -> String raise Syntax {
  let variants = []
  if p.eat("new") {
    p.constructors[name] = true
    variants.push("V_" + name + "(" + p.ty() + ")")
  } else {
    p.need("(")
    if p.peek().text != "|" {
      let fields = []
      while !p.eat(")") {
        let field = p.ident()
        p.need(":")
        let mut_kw = if p.mut_fields.contains(field) { "mut " } else { "" }
        fields.push(mut_kw + "f_" + field + " : " + p.ty())
        if !p.eat(",") { p.need(")"); break }
      }
      p.records[name] = true
      return "struct Ty_" + name + " {\n  " + fields.join("\n  ") + "\n}"
    }
    while p.eat("|") {
      let v = p.ident()
      let has_arg = p.peek().text != "|" && p.peek().text != ")"
      p.constructors[v] = has_arg
      let arg = if has_arg { "(" + p.ty() + ")" } else { "" }
      variants.push("V_" + v + arg)
    }
    p.need(")")
  }
  "enum Ty_" + name + " {\n  " + variants.join("\n  ") + "\n}"
}

///|
fn Parser::pattern(p : Parser) -> String raise Syntax {
  if p.eat("(") {
    if p.eat(")") { return "_" }
    let parts = [p.pattern()]
    while p.eat(",") { parts.push(p.pattern()) }
    p.need(")")
    return if parts.length() == 1 { parts[0] } else { "(" + parts.join(", ") + ")" }
  }
  if p.peek().text[0] == 34 { return p.take() }
  if digit(p.peek().text[0].to_int()) {
    return if p.uses_i32 { p.take() } else { p.take() + "U" }
  }
  let v = p.ident()
  match v {
    "_" | "true" | "false" => v
    "none" => "None"
    "some" => "Some(" + p.pattern() + ")"
    "ok" => "Ok(" + p.pattern() + ")"
    "err" => "Err(" + p.pattern() + ")"
    _ => match p.constructors.get(v) {
      Some(true) => "V_" + v + "(" + p.pattern() + ")"
      Some(false) => "V_" + v
      None => "v_" + v
    }
  }
}

///|
fn Parser::clauses(p : Parser, arity : Int, param_types : Array[String]) -> String raise Syntax {
  let col = p.peek().col
  let cases = []
  if p.peek().text != "|" { fail(p.peek(), "expected clause") }
  while p.peek().col == col && p.eat("|") {
    let patterns = []
    for i = 0; i < arity; i = i + 1 {
      let pat = p.pattern()
      if i < param_types.length() && param_types[i] == "UInt" && pat.has_prefix("v_") {
        p.uint_vars[pat] = true
      }
      patterns.push(pat)
    }
    let pat = if arity == 1 { patterns[0] } else { "(" + patterns.join(", ") + ")" }
    let cond = if p.eat("when") { " if " + p.expr(0) } else { "" }
    p.need("->")
    let body = p.steps(col)
    cases.push(pat + cond + " => " + body)
  }
  "{\n  " + cases.join("\n  ") + "\n}"
}

///|
fn Parser::binding(p : Parser) -> String raise Syntax {
  let pat = p.pattern()
  let ann = if p.eat(":") { " : " + p.ty() } else { "" }
  p.need(":=")
  "let " + pat + ann + " = " + p.expr(0)
}

///|
fn Parser::steps(p : Parser, col : Int) -> String raise Syntax {
  let lines = []
  while true {
    let code = if p.eat("let") { p.binding() } else { p.expr(0) }
    lines.push(code)
    let next = p.peek()
    if next.col <= col || next.line == p.tokens[p.pos - 1].line ||
       next.text == "|" || next.text == ")" || next.text == "<eof>" { break }
  }
  if lines.length() == 1 { lines[0] } else { "{ " + lines.join(";\n  ") + " }" }
}

///|
fn Parser::decl(p : Parser) -> String raise Syntax {
  p.need("let")
  let name = p.ident()
  if name == "env" {
    while !p.eat("(") {
      p.need(".")
      if p.peek().text != "(" { ignore(p.ident()) }
    }
    let mut depth = 1
    while depth > 0 {
      match p.take() {
        "(" => depth += 1
        ")" => depth -= 1
        _ => ()
      }
    }
    return ""
  }
  let types = []
  p.generic.clear()
  p.uint_vars.clear()
  let mut raises = ""
  if p.eat(":") {
    types.push(p.ty())
    while p.eat("->") { types.push(p.ty()) }
    if p.eat("/") {
      while p.peek().text != ":=" {
        match p.peek().text {
          "fail" => {
            ignore(p.take())
            match p.take() {
              "string" => {
                raises = " raise LmFailure"
                p.helpers["failure"] = true
              }
              "oom" | "out_of_range" => ()
              _ => fail(p.peek(), "unsupported failure type")
            }
          }
          "log" | "alloc" | "state" | "diverge" | "," => ignore(p.take())
          _ => fail(p.peek(), "unsupported effect")
        }
      }
    }
  }
  p.need(":=")
  if name == "main" {
    p.need("|")
    p.need("(")
    p.need(")")
    p.need("->")
    let body = p.steps(1)
    return "fn main {\n  ignore(" + body + ")\n}"
  }
  if types.length() == 0 {
    if p.peek().text[0] == 34 {
      return "let v_" + name + " : String = " + p.expr(0)
    }
    return p.adt(name)
  }
  if types.length() == 1 {
    return "let v_" + name + " : " + types[0] + " = " + p.expr(0)
  }
  let params = []
  let args = []
  let arity = types.length() - 1
  for i = 0; i < arity; i = i + 1 {
    params.push("a\{i} : " + types[i])
    args.push("a\{i}")
  }
  let value = if arity == 1 { "a0" } else { "(" + args.join(", ") + ")" }
  let params_ty = if p.generic.is_empty() { "" } else { "[" + p.generic.join(", ") + "]" }
  "fn" + params_ty + " v_" + name + "(" + params.join(", ") + ") -> " + types[arity] + raises +
    " {\n  match " + value + " " + p.clauses(arity, types) + "\n}"
}
