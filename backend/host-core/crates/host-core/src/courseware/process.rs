use anyhow::{anyhow, Result};
use std::process::ExitStatus;
use std::time::Duration;
use tokio::process::Child;

pub(super) const RSS_UNAVAILABLE: &str = "Worker RSS unavailable";

pub(super) fn exit_result(result: std::io::Result<ExitStatus>) -> Result<()> {
    match result {
        Ok(status) if status.success() => Ok(()),
        Ok(status) => Err(anyhow!("PPTX worker failed ({status})")),
        Err(error) => Err(error.into()),
    }
}

pub(super) async fn confirm_exit(child: &mut Child, missing_rss: anyhow::Error) -> Result<()> {
    // Linux can drop memory fields before reporting a zombie; require an actual exit, never assume success.
    match tokio::time::timeout(Duration::from_millis(100), child.wait()).await {
        Ok(result) => exit_result(result),
        Err(_) => Err(missing_rss),
    }
}

#[cfg(target_os = "macos")]
pub(super) fn opened_path(file: &std::fs::File) -> std::io::Result<std::path::PathBuf> {
    use std::{
        ffi::{CStr, OsStr},
        os::{fd::AsRawFd, unix::ffi::OsStrExt},
    };
    let mut buffer = [0i8; libc::PATH_MAX as usize];
    if unsafe { libc::fcntl(file.as_raw_fd(), libc::F_GETPATH, buffer.as_mut_ptr()) } == -1 {
        return Err(std::io::Error::last_os_error());
    }
    let bytes = unsafe { CStr::from_ptr(buffer.as_ptr()) }.to_bytes();
    Ok(OsStr::from_bytes(bytes).into())
}

#[cfg(windows)]
pub(super) fn opened_path(file: &std::fs::File) -> std::io::Result<std::path::PathBuf> {
    use std::{
        ffi::OsString,
        os::windows::{ffi::OsStringExt, io::AsRawHandle},
    };
    use windows_sys::Win32::Storage::FileSystem::GetFinalPathNameByHandleW;
    let mut buffer = vec![0u16; 512];
    loop {
        let length = unsafe {
            GetFinalPathNameByHandleW(
                file.as_raw_handle(),
                buffer.as_mut_ptr(),
                buffer.len() as u32,
                0,
            )
        } as usize;
        if length == 0 {
            return Err(std::io::Error::last_os_error());
        }
        if length < buffer.len() {
            return Ok(OsString::from_wide(&buffer[..length]).into());
        }
        buffer.resize(length + 1, 0);
    }
}

#[cfg(target_os = "macos")]
pub(super) fn worker_rss(pid: u32) -> Result<u64> {
    let mut info = std::mem::MaybeUninit::<libc::proc_taskinfo>::uninit();
    let size = std::mem::size_of::<libc::proc_taskinfo>() as i32;
    let read = unsafe {
        libc::proc_pidinfo(
            pid as i32,
            libc::PROC_PIDTASKINFO,
            0,
            info.as_mut_ptr().cast(),
            size,
        )
    };
    if read != size {
        return Err(anyhow!(RSS_UNAVAILABLE));
    }
    Ok(unsafe { info.assume_init() }.pti_resident_size)
}

#[cfg(windows)]
pub(super) fn worker_rss(pid: u32) -> Result<u64> {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows_sys::Win32::System::{
        ProcessStatus::{K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS},
        Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION},
    };
    let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if handle.is_null() {
        return Err(anyhow!(RSS_UNAVAILABLE));
    }
    let handle = unsafe { OwnedHandle::from_raw_handle(handle) };
    let mut info = PROCESS_MEMORY_COUNTERS::default();
    info.cb = std::mem::size_of_val(&info) as u32;
    if unsafe { K32GetProcessMemoryInfo(handle.as_raw_handle(), &mut info, info.cb) } == 0 {
        return Err(anyhow!(RSS_UNAVAILABLE));
    }
    Ok(info.WorkingSetSize.max(info.PeakWorkingSetSize) as u64)
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use tokio::process::Command;

    #[tokio::test]
    async fn unavailable_rss_requires_a_confirmed_successful_exit() {
        for (script, succeeds) in [("exit 0", true), ("exit 7", false)] {
            let mut child = Command::new("/bin/sh")
                .arg("-c")
                .arg(script)
                .kill_on_drop(true)
                .spawn()
                .unwrap();
            let result = confirm_exit(&mut child, anyhow!(RSS_UNAVAILABLE)).await;
            assert_eq!(result.is_ok(), succeeds);
            if !succeeds {
                assert!(result
                    .unwrap_err()
                    .to_string()
                    .starts_with("PPTX worker failed"));
            }
            assert!(child.try_wait().unwrap().is_some());
        }
    }

    #[tokio::test]
    async fn a_live_worker_still_fails_when_rss_remains_unavailable() {
        let mut child = Command::new("/bin/sh")
            .arg("-c")
            .arg("while :; do :; done")
            .kill_on_drop(true)
            .spawn()
            .unwrap();
        let result = confirm_exit(&mut child, anyhow!(RSS_UNAVAILABLE)).await;
        assert_eq!(result.unwrap_err().to_string(), RSS_UNAVAILABLE);
        assert!(child.try_wait().unwrap().is_none());
        child.kill().await.unwrap();
        child.wait().await.unwrap();
    }
}
