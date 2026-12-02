import {
  KEYBOARD_SHORTCUTS, isAllowedKeybinding, isReservedKeybinding, keybindingFromEvent,
  keybindingsConflict, migrateKeybindingOverrides, normalizeKeybinding, resolveKeybinding,
  type KeyboardShortcutId, type KeybindingOverrides, type ShortcutPlatform,
} from '../renderer/vendor/packages/shared/src/keyboard-shortcuts';

export const desktopShortcuts=KEYBOARD_SHORTCUTS.filter(shortcut=>shortcut.id!=='toggleWindow');
const keyNames:Record<string,string>={
  Comma:',',Period:'.',Equal:'plus',Minus:'minus',Slash:'/',Backslash:'\\',Semicolon:';',Quote:"'",
  BracketLeft:'[',BracketRight:']',Backquote:'`',ArrowUp:'up',ArrowDown:'down',ArrowLeft:'left',ArrowRight:'right',
};
export function nativeKeystroke(binding:string) {
  return binding.split('+').map(part=>keyNames[part]??part.toLowerCase()).join('+');
}
export function shortcutBinding(id:KeyboardShortcutId,overrides:KeybindingOverrides|undefined,platform:ShortcutPlatform){
  const shortcut=desktopShortcuts.find(item=>item.id===id);
  return shortcut?resolveKeybinding(shortcut,migrateKeybindingOverrides(overrides),platform):null;
}
export function parseShortcut(input:string,platform:ShortcutPlatform){
  const parts=input.trim().replace(/[\s]+/g,'').split('+');
  const key=parts.pop()??'';
  const modifiers=parts.map(part=>part.toLowerCase());
  if(modifiers.some(part=>!['mod','ctrl','control','cmd','command','alt','option','shift','meta'].includes(part)))return null;
  const command=modifiers.some(part=>['cmd','command','meta'].includes(part));
  const ctrl=modifiers.includes('ctrl')||modifiers.includes('control'),mod=modifiers.includes('mod');
  if(command&&platform!=='darwin')return null;
  const fromEvent=keybindingFromEvent({key,
    metaKey:command||platform==='darwin'&&mod,ctrlKey:ctrl||platform!=='darwin'&&mod,
    altKey:modifiers.includes('alt')||modifiers.includes('option'),shiftKey:modifiers.includes('shift')},platform);
  return fromEvent??normalizeKeybinding([...modifiers.map(part=>part[0].toUpperCase()+part.slice(1)),key].join('+'));
}
export function shortcutIssue(id:KeyboardShortcutId,binding:string|null,overrides:KeybindingOverrides|undefined,platform:ShortcutPlatform){
  if(!binding||!isAllowedKeybinding(binding))return {kind:'modifier' as const};
  if(isReservedKeybinding(binding,platform)||['Mod+F','Alt+Enter',platform==='darwin'?'Mod+M':'Mod+Q'].includes(binding)
    ||(id!=='toggleFullScreen'&&(platform==='darwin'?binding==='Mod+Ctrl+F':binding==='F11')))return {kind:'reserved' as const};
  const conflict=desktopShortcuts.find(shortcut=>shortcut.id!==id&&keybindingsConflict(shortcutBinding(shortcut.id,overrides,platform),binding));
  return conflict?{kind:'conflict' as const,action:conflict.id}:null;
}
