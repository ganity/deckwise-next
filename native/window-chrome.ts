import {platform} from 'nsh';
import {isAvailable, titleBar, windowState} from 'nsh/desktop';

export const windowTitleBarHeight = 46;

export function windowCaptionRight() {
  const area = titleBar();
  // GTK and Windows can paint the buttons before reporting their first bounds.
  return area.height || !isAvailable || platform.os === 'macos' || windowState()?.mode === 'fullScreen' ? area.right : 150;
}
