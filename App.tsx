import {mount, View} from 'nsh';
import {Application, Tray, Window} from 'nsh/desktop';
import trayIcon from './assets/tray.svg';
import {AuthGate} from './native/AuthGate';
import {BackgroundOffice} from './native/BackgroundOffice';

function DeckWiseApp() {
  let close:(()=>void)|undefined;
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
