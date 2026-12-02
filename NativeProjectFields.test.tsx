import {expect, open, test} from 'nsh/test';

for (const theme of ['dark', 'light'] as const) {
  test('empty project name has a visible field in ' + theme + ' mode', async () => {
    const app = await open('./App.tsx', {width: 1200, height: 800, network: {
      'http://127.0.0.1:8795/api/bootstrap': {body: {settings: {theme}, projects: [], sessions: [], providers: [], auth: {status: 'signedOut'}}},
    }});
    await app.press('label:新建项目');
    const field = 'label:项目名称';
    await app.waitFor(field);
    await app.screenshot('.tools/results/project-name-' + theme + '.png');
    expect(app.viewStyle(field)?.backgroundColor).toBe(theme === 'dark' ? '#181818ff' : '#f3f3f3ff');
    expect(app.enabled('label:保存')).toBe(false);
    await app.type(field, '培训资料');
    expect(app.value(field)).toBe('培训资料');
    expect(app.enabled('label:保存')).toBe(true);
  });
}
