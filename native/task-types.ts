export const taskTypes = {
  plain: { label: '普通 PPT（PM）', short: 'PM', style: 'bg-[#e6edf7] dark:bg-[#222f44] text-[#354e72] dark:text-[#b8cff1]' },
  scene: { label: '场景', short: '场景', style: 'bg-[#e2efe8] dark:bg-[#20382f] text-[#2c5b48] dark:text-[#a0d8bf]' },
  import: { label: '导入', short: '导入', style: 'bg-[#f3eadc] dark:bg-[#3a3021] text-[#6b502b] dark:text-[#e5c599]' },
} as const;

export function taskTypeInfo(type: unknown) {
  return type === 'plain' || type === 'scene' || type === 'import' ? taskTypes[type] : undefined;
}
