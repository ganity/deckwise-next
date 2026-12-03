use nsh_updater::{Config, Download, install::Installation};
use reqwest::blocking::Client;
#[cfg(windows)]
use std::os::windows::io::{FromRawHandle, OwnedHandle};
use std::{
    env,
    error::Error,
    fs::{self, File},
    io::{self, Read, Write},
    path::Path,
    time::Duration,
};

fn metadata(client: &Client, url: &str, limit: u64) -> Result<Vec<u8>, Box<dyn Error>> {
    let mut bytes = Vec::new();
    client
        .get(url)
        .timeout(Duration::from_secs(20))
        .send()?
        .error_for_status()?
        .take(limit + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit {
        return Err("update metadata is too large".into());
    }
    Ok(bytes)
}

fn update(root: &Path, work: &Path, version: &str) -> Result<(), Box<dyn Error>> {
    let runner = root.join("desktop/DeckWise Next.exe");
    let config = Config::parse(&fs::read(root.join("desktop/nsh/assets/nsh-updater.json"))?)?;
    let client = Client::builder()
        .https_only(true)
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(1800))
        .build()?;
    let manifest = metadata(&client, &config.manifest_url(), 4 * 1024 * 1024)?;
    let signature = metadata(
        &client,
        &config.signature_url().ok_or("missing update signing key")?,
        4096,
    )?;
    let offer = config
        .check(&manifest, Some(&signature), &nsh_updater::platform())?
        .filter(|offer| offer.version == version)
        .ok_or("the selected release has changed; check again")?;
    let size = offer
        .size
        .filter(|size| *size > 0)
        .ok_or("missing update size")?;
    let mut download = Download::new(&offer.sha256.ok_or("missing update hash")?, Some(size));
    let archive = work.join("update.zip");
    let mut output = File::create(&archive)?;
    let mut input = client.get(offer.url).send()?.error_for_status()?;
    let mut bytes = [0; 64 * 1024];
    let mut progress = 0;
    loop {
        let count = input.read(&mut bytes)?;
        if count == 0 {
            break;
        }
        let received = download.update(&bytes[..count])?;
        output.write_all(&bytes[..count])?;
        let percent = ((received as u128 * 100) / size as u128) as u8;
        if percent != progress {
            progress = percent;
            println!("progress {percent}");
        }
    }
    download.finish()?;
    output.sync_all()?;
    drop(output);
    let installation = Installation::directory(root, &runner).ok_or("invalid install directory")?;
    installation.remove_leftovers();
    let staged = installation.stage(&archive)?;
    fs::remove_file(&archive)?;
    println!("ready");
    io::stdout().flush()?;
    let mut command = String::new();
    if io::stdin().read_line(&mut command)? > 0 && command.trim_end() == "install" {
        let _lock = installer_lock()?;
        staged.finish()?;
    }
    Ok(())
}

#[cfg(windows)]
fn installer_lock() -> Result<OwnedHandle, Box<dyn Error>> {
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn CreateMutexW(attributes: *const (), owned: i32, name: *const u16) -> *mut ();
        fn GetLastError() -> u32;
    }
    // The normal launcher and NSIS both hold this named handle until they exit.
    let name: Vec<u16> = "Local\\DeckWiseNextDesktop"
        .encode_utf16()
        .chain([0])
        .collect();
    for _ in 0..120 {
        let handle = unsafe { CreateMutexW(std::ptr::null(), 0, name.as_ptr()) };
        let error = unsafe { GetLastError() };
        if handle.is_null() {
            return Err(io::Error::from_raw_os_error(error as i32).into());
        }
        let lock = unsafe { OwnedHandle::from_raw_handle(handle.cast()) };
        if error != 183 {
            return Ok(lock);
        }
        drop(lock);
        std::thread::sleep(Duration::from_millis(250));
    }
    Err("DeckWise did not exit before the updater timed out".into())
}

#[cfg(not(windows))]
fn installer_lock() -> Result<File, Box<dyn Error>> {
    Err("the DeckWise update helper runs only on Windows".into())
}

fn main() -> Result<(), Box<dyn Error>> {
    let mut args = env::args_os().skip(1);
    let root = args.next().ok_or("missing install directory")?;
    let version = args.next().ok_or("missing version")?;
    let executable = env::current_exe()?;
    let work = executable.parent().ok_or("missing update workspace")?;
    let result = update(
        Path::new(&root),
        work,
        version.to_str().ok_or("invalid version")?,
    );
    let _ = fs::remove_file(work.join("update.zip"));
    result
}
