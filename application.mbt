///| Forward references need the declared arity before a call can be lowered.
fn signatures(tokens : Array[Token]) -> Map[String, Int] {
  let arities = {}
  let mut i = 0
  while i + 2 < tokens.length() {
    if tokens[i].text != "let" || tokens[i].col != 1 || tokens[i + 2].text != ":" {
      i += 1
      continue
    }
    let name = "v_" + tokens[i + 1].text
    i += 3
    let mut depth = 0
    let mut arity = 0
    while i < tokens.length() {
      match tokens[i].text {
        "let" | ":=" | "/" => break
        "(" => depth += 1
        ")" => depth -= 1
        "->" if depth == 0 => arity += 1
        _ => ()
      }
      i += 1
    }
    if arity > 0 { arities[name] = arity }
  }
  arities
}

///| Forward references to record constructors need record names before lowering.
fn record_names(tokens : Array[Token]) -> Map[String, Bool] {
  let recs : Map[String, Bool] = Map::new()
  let mut i = 0
  while i + 4 < tokens.length() {
    if tokens[i].text == "let" && tokens[i].col == 1 &&
       tokens[i + 2].text == ":=" && tokens[i + 3].text == "(" &&
       tokens[i + 4].text != "|" {
      recs[tokens[i + 1].text] = true
    }
    i += 1
  }
  recs
}

///| Only mark struct fields `mut` when assigned via `.field :=`.
fn mutated_fields(tokens : Array[Token]) -> Map[String, Bool] {
  let fields : Map[String, Bool] = Map::new()
  let mut i = 0
  while i + 2 < tokens.length() {
    if tokens[i].text == "." && letter(tokens[i + 1].text[0].to_int()) &&
       tokens[i + 2].text == ":=" {
      fields[tokens[i + 1].text] = true
    }
    i += 1
  }
  fields
}

///| Capture supplied arguments now. Inlining them in the closure repeats effects.
fn partial(f : String, args : Array[String], arity : Int) -> String {
  let bindings = []
  let params = []
  let all = []
  for i = 0; i < arity; i = i + 1 {
    let arg = "lm_arg\{i}"
    all.push(arg)
    if i < args.length() {
      bindings.push("let " + arg + " = " + args[i])
    } else {
      params.push(arg)
    }
  }
  "{ " + bindings.join("; ") + "; (" + params.join(", ") + ") => " +
    f + "(" + all.join(", ") + ") }"
}
