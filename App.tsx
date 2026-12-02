import {mount} from 'nsh';
import {Application, Tray, Window} from 'nsh/desktop';
import trayIcon from './assets/tray.svg';
import {NativeDesktop} from './native/Desktop';

function DeckWiseApp() {
  Application.setQuitMode('explicit');
  Application.on('reopen', () => Window.get('main')?.focus());
  Tray.set({
    icon: trayIcon,
    tooltip: 'DeckWise Next',
    onClick: () => Window.get('main')?.focus(),
    menu: [
      {label: '打开 DeckWise Next', onSelect: () => Window.get('main')?.focus()},
      {type: 'separator'},
      {role: 'quit'},
    ],
  });

  return (
    <Window
      id="main"
      title="DeckWise Next"
      defaultSize={{width: 1200, height: 800}}
      minSize={{width: 640, height: 480}}
      restoreBounds
      titleBar={{style: 'hidden', height: 46}}
      closeOnPress={false}
      onClosePress={() => Window.get('main')?.hide()}
    >
      <NativeDesktop/>
    </Window>
  );
}

mount(DeckWiseApp);
