use super::check_name;
use std::fs::{File, OpenOptions};
use std::io;
use std::os::windows::{
    ffi::OsStrExt,
    fs::{MetadataExt, OpenOptionsExt},
    io::AsRawHandle,
};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use windows_sys::Win32::Storage::FileSystem::{
    GetFileInformationByHandle, MoveFileExW, BY_HANDLE_FILE_INFORMATION,
    FILE_ATTRIBUTE_REPARSE_POINT, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT,
    FILE_LIST_DIRECTORY, FILE_READ_ATTRIBUTES, FILE_SHARE_READ, MOVEFILE_REPLACE_EXISTING,
    MOVEFILE_WRITE_THROUGH,
};

// Win32 renames take paths. Keep each ancestor open without write/delete sharing,
// so none can be renamed or turned into a junction while the transaction uses it.
struct Pinned {
    file: File,
    path: PathBuf,
    _parent: Option<Arc<Pinned>>,
}
pub(in crate::courseware) struct Directory(Arc<Pinned>);

fn reject_reparse(file: &File) -> io::Result<()> {
    if file.metadata()?.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "project path contains a reparse point",
        ))
    } else {
        Ok(())
    }
}
fn wide(path: &Path) -> Vec<u16> {
    path.as_os_str().encode_wide().chain(Some(0)).collect()
}

impl Directory {
    fn pin(path: PathBuf, parent: Option<Arc<Pinned>>) -> io::Result<Self> {
        let file = OpenOptions::new()
            .access_mode(FILE_LIST_DIRECTORY | FILE_READ_ATTRIBUTES)
            .share_mode(FILE_SHARE_READ)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
            .open(&path)?;
        reject_reparse(&file)?;
        if !file.metadata()?.is_dir() {
            return Err(io::Error::new(
                io::ErrorKind::NotADirectory,
                "expected project directory",
            ));
        }
        Ok(Self(Arc::new(Pinned {
            file,
            path,
            _parent: parent,
        })))
    }
    pub(in crate::courseware) fn open(path: &Path) -> io::Result<Self> {
        if !path.is_absolute() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "expected absolute project directory",
            ));
        }
        let mut parent = None;
        for ancestor in path.ancestors().collect::<Vec<_>>().into_iter().rev() {
            parent = Some(Self::pin(ancestor.to_owned(), parent)?.0);
        }
        Ok(Self(parent.expect("absolute path has a root")))
    }
    fn path(&self, name: &str) -> io::Result<PathBuf> {
        check_name(name)?;
        Ok(self.0.path.join(name))
    }
    pub(in crate::courseware) fn open_child(&self, name: &str) -> io::Result<Self> {
        Self::pin(self.path(name)?, Some(self.0.clone()))
    }
    pub(super) fn mkdir(&self, name: &str) -> io::Result<()> {
        std::fs::create_dir(self.path(name)?)
    }
    fn file(&self, name: &str, options: &mut OpenOptions) -> io::Result<File> {
        let file = options
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
            .open(self.path(name)?)?;
        reject_reparse(&file)?;
        Ok(file)
    }
    pub(super) fn open_read(&self, name: &str) -> io::Result<File> {
        self.file(name, OpenOptions::new().read(true))
    }
    pub(super) fn open_new(&self, name: &str) -> io::Result<File> {
        self.file(name, OpenOptions::new().write(true).create_new(true))
    }
    pub(in crate::courseware) fn open_lock(&self, name: &str) -> io::Result<File> {
        self.file(
            name,
            OpenOptions::new()
                .read(true)
                .write(true)
                .create(true)
                .share_mode(
                    FILE_SHARE_READ | windows_sys::Win32::Storage::FileSystem::FILE_SHARE_WRITE,
                ),
        )
    }
    // Windows does not support fsync on these directory handles. File data is
    // flushed before publication and namespace changes use a write-through move.
    pub(super) fn sync(&self) -> io::Result<()> {
        Ok(())
    }
    pub(in crate::courseware) fn identity(&self) -> io::Result<(u64, u64)> {
        file_identity(&self.0.file)
    }
    pub(super) fn rename(
        &self,
        name: &str,
        dest: &Self,
        target: &str,
        replace: bool,
    ) -> io::Result<()> {
        let source = wide(&self.path(name)?);
        let target = wide(&dest.path(target)?);
        let flags = MOVEFILE_WRITE_THROUGH
            | if replace {
                MOVEFILE_REPLACE_EXISTING
            } else {
                0
            };
        if unsafe { MoveFileExW(source.as_ptr(), target.as_ptr(), flags) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }
    pub(in crate::courseware) fn remove_tree(&self, name: &str) -> io::Result<()> {
        match std::fs::remove_dir_all(self.path(name)?) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
            result => result,
        }
    }
    pub(in crate::courseware) fn remove(&self, name: &str) -> io::Result<()> {
        std::fs::remove_file(self.path(name)?)
    }
}

pub(in crate::courseware) fn file_identity(file: &File) -> io::Result<(u64, u64)> {
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok((
        info.dwVolumeSerialNumber.into(),
        ((info.nFileIndexHigh as u64) << 32) | info.nFileIndexLow as u64,
    ))
}
