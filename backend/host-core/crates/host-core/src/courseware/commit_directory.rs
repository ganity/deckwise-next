//! Verified project files are accessed relative to a retained directory, one component at a time.
use anyhow::{ensure, Result};
use std::io::{self, Read, Write};
use std::path::Path;

#[cfg_attr(unix, path = "commit_directory/unix.rs")]
#[cfg_attr(windows, path = "commit_directory/windows.rs")]
mod platform;
#[cfg(all(windows, test))]
pub(super) use platform::file_identity;
pub(super) use platform::Directory;

fn check_name(name: &str) -> io::Result<()> {
    let path = Path::new(name);
    if path.file_name().is_none_or(|leaf| leaf != name) || name.contains(['/', '\\', ':', '\0']) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "invalid project file name",
        ));
    }
    Ok(())
}

impl Directory {
    pub(super) fn create_child(&self, name: &str) -> io::Result<Self> {
        self.mkdir(name)?;
        self.open_child(name)
    }
    pub(super) fn child(&self, name: &str) -> io::Result<Self> {
        match self.create_child(name) {
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => self.open_child(name),
            result => result,
        }
    }
    pub(super) fn read(&self, name: &str, limit: u64) -> Result<Option<Vec<u8>>> {
        let file = match self.open_read(name) {
            Ok(file) => file,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(error.into()),
        };
        let info = file.metadata()?;
        ensure!(
            info.is_file() && info.len() <= limit,
            "COURSEWARE_INVALID: bounded regular project file required"
        );
        let mut bytes = Vec::new();
        file.take(limit + 1).read_to_end(&mut bytes)?;
        ensure!(
            bytes.len() as u64 <= limit,
            "COURSEWARE_INVALID: project file grew beyond limit"
        );
        Ok(Some(bytes))
    }
    fn write_then_rename(&self, name: &str, bytes: &[u8], replace: bool) -> io::Result<()> {
        let temporary = format!("{}.tmp", uuid::Uuid::new_v4());
        self.write_staged(&temporary, name, bytes, replace)
    }
    pub(super) fn write_staged(
        &self,
        temporary: &str,
        name: &str,
        bytes: &[u8],
        replace: bool,
    ) -> io::Result<()> {
        let mut file = self.open_new(temporary)?;
        let written = file.write_all(bytes).and_then(|_| file.sync_all());
        drop(file);
        let result = written.and_then(|_| self.rename(temporary, self, name, replace));
        if result.is_err() {
            let _ = self.remove(temporary);
        }
        result
    }
    pub(super) fn publish(&self, name: &str, bytes: &[u8]) -> io::Result<()> {
        self.write_then_rename(name, bytes, false)
    }
    // The archive caller verifies the winning file by digest after publication.
    pub(super) fn publish_if_absent(&self, name: &str, bytes: &[u8]) -> io::Result<()> {
        match self.publish(name, bytes) {
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => Ok(()),
            result => result,
        }
    }
    pub(super) fn replace(&self, name: &str, bytes: &[u8]) -> io::Result<()> {
        self.write_then_rename(name, bytes, true)
    }
    pub(super) fn move_without_replace(&self, name: &str, dest: &Self, target: &str) -> Result<()> {
        Ok(self.rename(name, dest, target, false)?)
    }
}
