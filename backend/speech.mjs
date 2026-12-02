import { mkdir, open, writeFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { assertSpeechInputSize, runBuiltinSpeech } from './domain.mjs';
import { resolveAttachment } from './composer.mjs';

const mimeTypes = {'.wav':'audio/wav','.mp3':'audio/mpeg','.m4a':'audio/mp4','.mp4':'audio/mp4',
  '.ogg':'audio/ogg','.flac':'audio/flac','.webm':'audio/webm'};

async function runSpeech(core, role, input) {
  const binding = (await core.call('settings.get')).speech?.[role];
  if (!binding?.modelId || !(binding.protocol==='openai_audio'||role==='synthesize'&&binding.protocol==='openai_chat_audio'))
    throw Error(role==='transcribe'?'请先在模型设置中配置音频转写':'请先在模型设置中配置语音合成');
  const { provider } = await core.call('providers.get', { id: binding.providerId });
  if (!provider?.enabled || !provider.baseUrl) throw Error('音频转写服务商不可用');
  const base = new URL(provider.baseUrl);
  if (!['https:', 'http:'].includes(base.protocol) || base.username || base.password) throw Error('音频转写服务地址无效');
  const secret = await core.call('providers.getSecret', { id: provider.id });
  return runBuiltinSpeech({role,binding,...input}, {
    baseUrl:base.href,
    apiKey:secret.secretValue ?? secret.secret ?? secret.value,
    fetchImpl:(url, options)=>fetch(url, {...options, redirect:'error', signal:AbortSignal.timeout(60_000)}),
  });
}

export async function transcribeAttachment(core, directory, session, path) {
  const target = await resolveAttachment(directory, session, path);
  const mimeType = mimeTypes[extname(target).toLowerCase()];
  if (!mimeType) throw Error('请选择支持的音频附件');
  const file = await open(target, 'r');
  let bytes;
  try {
    const info = await file.stat();
    if (!info.isFile()) throw Error('请选择音频文件');
    assertSpeechInputSize(info.size);
    const buffer = Buffer.alloc(info.size + 1);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    if (bytesRead !== info.size) throw Error('音频文件已变化，请重试');
    bytes = buffer.subarray(0, bytesRead);
  } finally {
    await file.close();
  }
  const result = await runSpeech(core,'transcribe',{audio:{filename:basename(target),mimeType,bytes}});
  if (result.kind !== 'text') throw Error('音频转写服务未返回文字');
  return { text:result.text };
}

export async function synthesizeSpeech(core,directory,session,input) {
  if(typeof input!=='string'||!input.trim()||input.length>16000)throw Error('请输入 1 到 16000 字的朗读内容');
  const result=await runSpeech(core,'synthesize',{text:input.trim()});
  if(result.kind!=='audio'||!result.bytes.length)throw Error('语音合成服务未返回音频');
  const suffix=Object.keys(mimeTypes).find(ext=>mimeTypes[ext]===result.mimeType.split(';')[0]);
  if(!suffix)throw Error('语音合成服务返回了不支持的音频格式');
  const scratch=join(directory,'scratch',session.id);
  await mkdir(scratch,{recursive:true});
  const path=join(scratch,'speech-'+randomUUID()+suffix);
  await writeFile(path,result.bytes,{flag:'wx'});
  return {path,mimeType:result.mimeType};
}
