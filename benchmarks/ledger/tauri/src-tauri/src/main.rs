struct Ledger {
    categories: Vec<u32>,
    days: Vec<u32>,
    cents: Vec<u32>,
}

impl Ledger {
    fn new() -> Self {
        const ROWS: usize = 1_000_000;
        let mut categories = Vec::with_capacity(ROWS);
        let mut days = Vec::with_capacity(ROWS);
        let mut cents = Vec::with_capacity(ROWS);
        let mut seed = 42u64;
        let mut next = || {
            seed = seed * 48271 % 2147483647;
            seed as u32
        };
        for _ in 0..ROWS {
            categories.push(next() % 16);
            days.push(next() % 365);
            cents.push(next() % 1_000_000 + 1);
        }
        Self {
            categories,
            days,
            cents,
        }
    }
}

#[tauri::command]
fn read(state: tauri::State<Ledger>) -> usize {
    state.categories.len()
}

#[tauri::command]
fn sum(state: tauri::State<Ledger>, category: u32, first: u32, end: u32) -> u64 {
    let mut total = 0u64;
    for ((&cat, &day), &amount) in state.categories.iter().zip(&state.days).zip(&state.cents) {
        if cat == category && (first..end).contains(&day) {
            total += u64::from(amount);
        }
    }
    total
}

#[tauri::command]
fn masked(state: tauri::State<Ledger>, category: u32, first: u32, end: u32) -> u64 {
    let mut total = 0u64;
    for ((&cat, &day), &amount) in state.categories.iter().zip(&state.days).zip(&state.cents) {
        let matches = (cat == category) & (day >= first) & (day < end);
        total += u64::from(amount) * u64::from(matches);
    }
    total
}

#[tauri::command]
fn report(result: String) {
    println!("BENCH {result}");
}

fn main() {
    tauri::Builder::default()
        .activate_ignoring_other_apps(false)
        .manage(Ledger::new())
        .invoke_handler(tauri::generate_handler![read, sum, masked, report])
        .run(tauri::generate_context!())
        .expect("could not run ledger");
}
