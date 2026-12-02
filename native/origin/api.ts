// Adapter for the copied font catalog's desktop boundary.
import {request} from '../api';
export const api={listSystemFonts:():Promise<string[]>=>request('/api/fonts')};
