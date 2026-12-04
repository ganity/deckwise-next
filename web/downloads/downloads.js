const ossBase = 'https://trainwise.oss-cn-beijing.aliyuncs.com/deckwise-next/';
const suffixes = {
  'mac-arm64': 'macos-arm64.dmg',
  'mac-x64': 'macos-x64.dmg',
  'windows-setup': 'windows-x64-Setup.exe',
  'linux-x64': 'linux-x86_64.tar.gz',
};
const rows = [...document.querySelectorAll('[data-file]')];
const status = document.querySelector('#status');
const published = document.querySelector('#published');
const retry = document.querySelector('#retry');

async function loadDownloads() {
  status.textContent = '正在查询发布状态…';
  retry.hidden = true;
  try {
    const response = await fetch('./downloads.json', { cache: 'no-store', signal: AbortSignal.timeout(12000) });
    if (response.status === 404) {
      status.textContent = '首版暂未发布';
      for (const row of rows) row.querySelector('.availability').textContent = '暂未发布';
      return;
    }
    if (!response.ok) throw Error('下载清单不可用');
    const release = await response.json();
    const date = new Date(release.publishedAt);
    if (typeof release.version !== 'string' || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(release.version) ||
        typeof release.publishedAt !== 'string' || !Number.isFinite(date.getTime()) ||
        !release.files || typeof release.files !== 'object' || Array.isArray(release.files)) {
      throw Error('下载清单格式无效');
    }

    const downloads = rows.map(row => {
      const file = release.files[row.dataset.file];
      const name = `DeckWise-Next-${release.version}-${suffixes[row.dataset.file]}`;
      if (file === undefined) return null;
      if (file?.name !== name || !Number.isSafeInteger(file.size) || file.size <= 0 ||
          typeof file.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(file.sha256)) {
        throw Error('安装包信息无效');
      }
      return { file, url: new URL(`v${release.version}/${name}`, ossBase).href };
    });
    const ready = downloads.some(Boolean);
    status.textContent = ready ? `版本 ${release.version}` : '暂未发布';
    if (ready) {
      status.closest('.release').setAttribute('data-ready', '');
      published.dateTime = date.toISOString();
      published.textContent = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeZone: 'Asia/Shanghai' }).format(date);
      published.hidden = false;
    }
    for (const [index, row] of rows.entries()) {
      const availability = row.querySelector('.availability');
      const item = downloads[index];
      if (!item) {
        availability.textContent = '暂未发布';
        continue;
      }
      const meta = row.querySelector('small');
      meta.textContent += ` · ${new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 }).format(item.file.size / 1_000_000)}\u00a0MB`;
      const download = row.querySelector('.download');
      download.href = item.url;
      download.hidden = false;
      const checksum = row.querySelector('.checksum');
      checksum.href = `${item.url}.sha256`;
      checksum.hidden = false;
      availability.hidden = true;
    }
  } catch {
    status.textContent = '暂时无法获取下载信息';
    retry.hidden = false;
    for (const row of rows) row.querySelector('.availability').textContent = '暂不可用';
  }
}

retry.addEventListener('click', loadDownloads);
loadDownloads();
