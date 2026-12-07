import {cleanup, effect, mount, platform, View} from 'nsh';
import {Application, Tray, Window} from 'nsh/desktop';
import trayIcon from './assets/tray.svg';
import {AuthGate} from './native/AuthGate';
import {BackgroundOffice} from './native/BackgroundOffice';

function DeckWiseApp() {
  let close:(()=>void)|undefined;
  const showMain = () => Window.get('main')?.focus();
  Application.setQuitMode('explicit');
  cleanup(Application.on('reopen', showMain));
  effect(() => {
    Tray.set({
      // macOS and Windows can read the branded icon directly from the app package.
      icon: platform.os === 'linux' ? trayIcon : undefined,
      tooltip: 'DeckWise Next',
      onClick: platform.os === 'macos' ? undefined : showMain,
      menu: [
        {label: '打开 DeckWise Next', onSelect: showMain},
        {type: 'separator'},
        {label: '退出 DeckWise Next', role: 'quit'},
      ],
    });
  });
  cleanup(() => Tray.set(null));

  return (
    <Window
      id="main"
      title="DeckWise Next"
      defaultSize={{width: 1200, height: 800}}
      minSize={{width: 640, height: 480}}
      restoreBounds
      titleBar={{style: 'hidden', height: 46}}
      closeOnPress={false}
      onClosePress={() => {if(close)close();else Window.get('main')?.hide();}}
    >
      <View class="flex-1" style={{overflow:'hidden'}}>
        <AuthGate registerClose={handler=>{close=handler;}}/>
        <BackgroundOffice/>
      </View>
    </Window>
  );
}

mount(DeckWiseApp);
