import type {DesktopAuthState} from '../renderer/vendor/packages/shared/src/protocol';

export const authenticated: Extract<DesktopAuthState, {status: 'authenticated'}>;
