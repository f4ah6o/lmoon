///|
priv struct Token {
  text : String
  line : Int
  col : Int
}

///|
priv suberror Syntax {
  Invalid(String)
}

///|
fn fail(t : Token, reason : String) -> Unit raise Syntax {
  raise Invalid("\{t.line}:\{t.col}: \{reason} near '\{t.text}'")
}

///|
fn letter(c : Int) -> Bool {
  (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c == 95
}

///|
fn digit(c : Int) -> Bool {
  c >= 48 && c <= 57
}

///|
fn lex(s : String) -> Array[Token] raise Syntax {
  let out = []
  let mut i = 0
  let mut line = 1
  let mut base = 0
  while i < s.length() {
    let from = i
    let c = s[i].to_int()
    i += 1
    if c == 10 {
      line += 1
      base = i
      continue
    }
    if c == 32 || c == 13 || c == 9 { continue }
    if c == 47 && i < s.length() && s[i] == 47 {
      while i < s.length() && s[i] != 10 { i += 1 }
      continue
    }
    if letter(c) || digit(c) {
      while i < s.length() && (letter(s[i].to_int()) || digit(s[i].to_int())) {
        i += 1
      }
    } else if c == 34 {
      if i + 1 < s.length() && s[i] == 34 && s[i + 1] == 34 {
        let start_line = line
        let start_col = from - base + 1
        i += 2
        if i < s.length() && s[i] == 13 { i += 1 }
        if i < s.length() && s[i] == 10 {
          i += 1
          line += 1
          base = i
        }
        let body_start = i
        while i + 2 < s.length() && !(s[i] == 34 && s[i + 1] == 34 && s[i + 2] == 34) {
          if s[i] == 10 {
            line += 1
            base = i + 1
          }
          i += 1
        }
        if i + 2 >= s.length() {
          raise Invalid("\{start_line}:\{start_col}: unterminated multiline string")
        }
        let close_pos = i
        let indent = close_pos - base
        let body_end = if close_pos > base { base } else { close_pos }
        let buf = StringBuilder()
        buf.write_char('"')
        let mut j = body_start
        let mut at_bol = true
        while j < body_end {
          if at_bol {
            let mut k = 0
            while k < indent && j < body_end && s[j] == 32 {
              j += 1
              k += 1
            }
            at_bol = false
            if j >= body_end { break }
          }
          let ch = s[j].to_int()
          j += 1
          if ch == 10 {
            buf.write_string("\\n")
            at_bol = true
          } else if ch == 13 {
            buf.write_string("\\r")
          } else if ch == 9 {
            buf.write_string("\\t")
          } else if ch == 34 {
            buf.write_string("\\\"")
          } else if ch == 92 {
            buf.write_string("\\\\")
          } else {
            buf.write_char(ch.unsafe_to_char())
          }
        }
        buf.write_char('"')
        i += 3
        out.push({ text: buf.to_string(), line: start_line, col: start_col })
        continue
      }
      while i < s.length() && s[i] != 34 && s[i] != 10 {
        if s[i] == 92 { i += 1 }
        i += 1
      }
      if i >= s.length() || s[i] != 34 {
        raise Invalid("\{line}:\{from - base + 1}: unterminated string")
      }
      i += 1
    } else if i < s.length() {
      match s[from:i + 1].to_owned() {
        ":=" | "->" | "<=" | ">=" | "!=" | "==" | ".." | "<<" | ">>" | "&&" | "||" | "|>" => i += 1
        _ => ()
      }
    }
    out.push({ text: s[from:i].to_owned(), line, col: from - base + 1 })
  }
  out.push({ text: "<eof>", line, col: i - base + 1 })
  out
}
