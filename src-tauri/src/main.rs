// Без чёрного окна консоли в готовой программе.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    fabula_lib::run()
}
