#![windows_subsystem = "windows"]

use std::{
    env, io,
    process::{self, Command},
};

#[cfg(windows)]
fn reopen_desktop() -> bool {
    use std::ptr;

    #[repr(C)]
    struct CopyData {
        kind: usize,
        length: u32,
        data: *const u8,
    }
    #[link(name = "user32")]
    extern "system" {
        fn FindWindowExW(
            parent: isize,
            after: isize,
            class: *const u16,
            title: *const u16,
        ) -> isize;
        fn GetPropW(window: isize, name: *const u16) -> isize;
        fn GetWindowThreadProcessId(window: isize, pid: *mut u32) -> u32;
        fn AllowSetForegroundWindow(pid: u32) -> i32;
        fn SendMessageTimeoutW(
            window: isize,
            msg: u32,
            wparam: usize,
            lparam: isize,
            flags: u32,
            timeout_ms: u32,
            result: *mut usize,
        ) -> isize;
    }

    // NSH 0.8's single-instance receiver also works when the main window is hidden.
    let property: Vec<u16> = "nsh.app.com.trainwise.deckwise.next"
        .encode_utf16()
        .chain([0])
        .collect();
    let mut window = 0;
    loop {
        window = unsafe { FindWindowExW(0, window, ptr::null(), ptr::null()) };
        if window == 0 {
            return false;
        }
        if unsafe { GetPropW(window, property.as_ptr()) } != 0 {
            break;
        }
    }
    let payload = br#"{"args":[]}"#;
    let copy = CopyData {
        kind: 0x4E53_4849,
        length: payload.len() as u32,
        data: payload.as_ptr(),
    };
    let mut pid = 0;
    let mut result = 0;
    unsafe {
        GetWindowThreadProcessId(window, &mut pid);
        AllowSetForegroundWindow(pid);
        SendMessageTimeoutW(
            window,
            0x004A,
            0,
            &copy as *const _ as isize,
            2,
            5000,
            &mut result,
        );
    }
    result == 1
}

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
                if env::args_os().len() == 1 && reopen_desktop() {
                    return Ok(0);
                }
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
