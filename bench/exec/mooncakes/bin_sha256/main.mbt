///|
fn main {
  let seed : Bytes = b"lmoon-bench-sha256-seed-v1-00000"
  let mut state : FixedArray[Byte] = FixedArray::makei(32, fn(i) { seed[i] })
  for _i = 0; _i < 50000; _i = _i + 1 {
    state = @crypto.sha256(state)
  }
  println(@crypto.bytes_to_hex_string(state))
}
