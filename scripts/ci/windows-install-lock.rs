use std::{
    io,
    os::windows::io::{FromRawHandle, OwnedHandle},
};

pub const DESKTOP_LOCK: &str = "Local\\DeckWiseNextDesktop";
pub const UPDATE_LOCK: &str = "Local\\DeckWiseNextUpdate";

#[link(name = "kernel32")]
unsafe extern "system" {
    fn CreateMutexW(attributes: *const (), owned: i32, name: *const u16) -> *mut ();
    fn GetLastError() -> u32;
}

pub fn try_lock(name: &str) -> io::Result<Option<OwnedHandle>> {
    const ERROR_ALREADY_EXISTS: u32 = 183;
    let name: Vec<u16> = name.encode_utf16().chain([0]).collect();
    let (handle, error) = unsafe {
        let handle = CreateMutexW(std::ptr::null(), 0, name.as_ptr());
        (handle, GetLastError())
    };
    if handle.is_null() {
        return Err(io::Error::from_raw_os_error(error as i32));
    }
    let handle = unsafe { OwnedHandle::from_raw_handle(handle.cast()) };
    Ok((error != ERROR_ALREADY_EXISTS).then_some(handle))
}
