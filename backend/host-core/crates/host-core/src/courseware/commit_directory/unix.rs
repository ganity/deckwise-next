use super::check_name;
use rustix::fs::{self, AtFlags, Mode, OFlags};
use std::{fs::File, io, os::unix::fs::MetadataExt, path::Path};

pub(in crate::courseware) struct Directory(File);

impl Directory {
    pub(in crate::courseware) fn open(path: &Path) -> io::Result<Self> {
        Ok(Self(
            fs::open(
                path,
                OFlags::RDONLY | OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC,
                Mode::empty(),
            )?
            .into(),
        ))
    }
    fn file(&self, name: &str, flags: OFlags) -> io::Result<File> {
        check_name(name)?;
        Ok(fs::openat(
            &self.0,
            name,
            flags | OFlags::NOFOLLOW | OFlags::NONBLOCK | OFlags::CLOEXEC,
            Mode::from_raw_mode(0o666),
        )?
        .into())
    }
    pub(in crate::courseware) fn open_child(&self, name: &str) -> io::Result<Self> {
        Ok(Self(self.file(name, OFlags::RDONLY | OFlags::DIRECTORY)?))
    }
    pub(super) fn mkdir(&self, name: &str) -> io::Result<()> {
        check_name(name)?;
        fs::mkdirat(&self.0, name, Mode::from_raw_mode(0o777))?;
        self.sync()
    }
    pub(super) fn open_read(&self, name: &str) -> io::Result<File> {
        self.file(name, OFlags::RDONLY)
    }
    pub(super) fn open_new(&self, name: &str) -> io::Result<File> {
        self.file(name, OFlags::WRONLY | OFlags::CREATE | OFlags::EXCL)
    }
    pub(in crate::courseware) fn open_lock(&self, name: &str) -> io::Result<File> {
        self.file(name, OFlags::RDWR | OFlags::CREATE)
    }
    pub(super) fn sync(&self) -> io::Result<()> {
        self.0.sync_all()
    }
    pub(in crate::courseware) fn identity(&self) -> io::Result<(u64, u64)> {
        let info = self.0.metadata()?;
        Ok((info.dev() as u64, info.ino()))
    }
    pub(super) fn rename(
        &self,
        name: &str,
        dest: &Self,
        target: &str,
        replace: bool,
    ) -> io::Result<()> {
        check_name(name)?;
        check_name(target)?;
        if replace {
            fs::renameat(&self.0, name, &dest.0, target)?;
        } else {
            #[cfg(any(
                target_os = "linux",
                target_os = "macos",
                target_os = "android",
                target_os = "ios"
            ))]
            fs::renameat_with(&self.0, name, &dest.0, target, fs::RenameFlags::NOREPLACE)?;
            #[cfg(not(any(
                target_os = "linux",
                target_os = "macos",
                target_os = "android",
                target_os = "ios"
            )))]
            {
                fs::linkat(&self.0, name, &dest.0, target, AtFlags::empty())?;
                fs::unlinkat(&self.0, name, AtFlags::empty())?;
            }
        }
        dest.sync()?;
        if !std::ptr::eq(self, dest) {
            self.sync()?;
        }
        Ok(())
    }
    pub(in crate::courseware) fn remove_tree(&self, name: &str) -> io::Result<()> {
        let child = match self.open_child(name) {
            Ok(child) => child,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
            Err(e) => return Err(e),
        };
        if child.identity()?.0 != self.identity()?.0 {
            return Err(io::Error::other(
                "copy staging directory crossed a filesystem",
            ));
        }
        for entry in fs::Dir::read_from(&child.0)? {
            let entry = entry?;
            let leaf = entry.file_name().to_str().map_err(io::Error::other)?;
            if leaf == "." || leaf == ".." {
                continue;
            }
            match child.open_child(leaf) {
                Ok(_) => child.remove_tree(leaf)?,
                Err(_) => child.remove(leaf)?,
            }
        }
        fs::unlinkat(&self.0, name, AtFlags::REMOVEDIR)?;
        self.sync()
    }
    pub(in crate::courseware) fn remove(&self, name: &str) -> io::Result<()> {
        check_name(name)?;
        fs::unlinkat(&self.0, name, AtFlags::empty())?;
        self.sync()
    }
}
