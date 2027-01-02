///|
fn main {
  let n = 8192
  let rounds = 40
  let buf : Array[UInt] = Array::make(n, 0U)
  let mut xor_sum : UInt = 0U
  let mut last_first : UInt = 0U
  let mut last_mid : UInt = 0U
  let mut last_last : UInt = 0U
  for r = 0; r < rounds; r = r + 1 {
    let mut x : UInt = ((12345 + r * 17) % 65537).reinterpret_as_uint()
    for i = 0; i < n; i = i + 1 {
      x = (x * 75U + 74U) % 65537U
      buf[i] = x
    }
    buf.sort()
    last_first = buf[0]
    last_mid = buf[4096]
    last_last = buf[8191]
    xor_sum = xor_sum ^ last_first ^ last_mid ^ last_last
  }
  println(
    "sorted=8192 rounds=40 first=\{last_first} mid=\{last_mid} last=\{last_last} xor=\{xor_sum}",
  )
}
