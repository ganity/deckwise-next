#![windows_subsystem = "windows"]

use std::{
    env, io,
    process::{self, Command},
};

fn launch() -> io::Result<i32> {
    let executable = env::current_exe()?;
    let directory = executable.parent().expect("launcher directory");
    #[cfg(target_os = "macos")]
    let (root, bun) = (directory.join("../Resources/deckwise"), "bin/bun");
    #[cfg(windows)]
    let (root, bun) = (directory.to_owned(), "bin/bun.exe");

    let mut command = Command::new(root.join(bun));
    command
        .current_dir(&root)
        .arg(root.join("start.mjs"))
        .args(env::args_os().skip(1));

    #[cfg(target_os = "macos")]
    {
        use std::os::unix::process::CommandExt;
        Err(command.exec())
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;

        #[link(name = "kernel32")]
        extern "system" {
            fn CreateMutexW(attributes: *const (), owned: i32, name: *const u16) -> *mut ();
            fn GetLastError() -> u32;
        }

        // Keep the mutex until the launcher exits so NSIS cannot replace files in use.
        let name: Vec<u16> = "Local\\DeckWiseNextDesktop"
            .encode_utf16()
            .chain([0])
            .collect();
        unsafe {
            if CreateMutexW(std::ptr::null(), 0, name.as_ptr()).is_null() {
                return Err(io::Error::last_os_error());
            }
            if GetLastError() == 183 {
                return Err(io::Error::new(
                    io::ErrorKind::AlreadyExists,
                    "DeckWise Next is already running or being installed",
                ));
            }
        }
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        Ok(command
            .creation_flags(CREATE_NO_WINDOW)
            .status()?
            .code()
            .unwrap_or(1))
    }
}

fn main() {
    match launch() {
        Ok(code) => process::exit(code),
        Err(error) => {
            eprintln!("Could not start DeckWise Next: {error}");
            process::exit(1);
        }
    }
}
