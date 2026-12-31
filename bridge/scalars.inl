
// Values outside JavaScript's exact integer range are private wire tags.
// No app code, state mutations, services, or UI effects run in a scalar read.
priv const SCALAR_LIMIT: i64 = 9007199254740991
priv const SCALAR_FALSE: i64 = 9007199254740992
priv const SCALAR_TRUE: i64 = 9007199254740993
priv const SCALAR_RANGE: i64 = 9007199254740994
priv const SCALAR_MISSING: i64 = 9007199254740995

priv fn scalar_bool(value: bool) -> i64 { if value { SCALAR_TRUE } else { SCALAR_FALSE } }
priv fn scalar_i64(value: i64) -> i64 {
    if value < -SCALAR_LIMIT || value > SCALAR_LIMIT { SCALAR_RANGE } else { value }
}
priv fn scalar_u64(value: u64) -> i64 {
    if value > 9007199254740991u64 { SCALAR_RANGE } else { value.to_i64() }
}
priv fn scalar_length<T>(values: Vec<T>) -> u64 { values.len() }

priv fn scalar_value(state: app.State, name: str) -> i64 {
    match name {
// GETTERS
        _ => SCALAR_MISSING
    }
}

// Ordinary commands, batches, live reload and non-WebKit transports use
// the same getters, after the normal grant and payload checks.
priv fn scalar_reply(state: app.State, req: capillary.Request) -> Option<capillary.Reply> {
    if req.kind != .Invoke { return .None }
    let value = scalar_value(state, req.name)
    if value == SCALAR_MISSING { return .None }
    if req.data.trim() != "null" { return .Some(capillary.invalid()) }
    if value == SCALAR_RANGE { return .Some(capillary.error("range", "Unsafe integer.")) }
    if value == SCALAR_TRUE || value == SCALAR_FALSE { return .Some(capillary.ok(value == SCALAR_TRUE)) }
    .Some(capillary.ok(value))
}

@export("cap_scalar")
pub fn scalar(token: u64, id: [u8], name: [u8]) -> i64 {
    if id.len() > 64 || name.len() > 64 { return SCALAR_MISSING }
    let window = std.text.from_utf8_slice(id) ?? return SCALAR_MISSING
    let command = std.text.from_utf8_slice(name) ?? return SCALAR_MISSING
    let .Some(value) = std.hot.try_with_box<Session, i64>(token, { session =>
        for w in session.config.windows {
            if w.id == window && w.commands.contains(command) {
                return scalar_value(session.state, command)
            }
        }
        SCALAR_MISSING
    }) else { return SCALAR_MISSING }
    value
}
