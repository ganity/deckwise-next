import {authenticated} from './fixtures/desktop-auth.mjs';
import {expect, open, test} from 'nsh/test';

for (const theme of ['dark', 'light'] as const) {
  test('project fields and menu options are readable in ' + theme + ' mode', async () => {
    const app = await open('./App.tsx', {width: 1200, height: 800, network: {
      'http://127.0.0.1:8795/api/bootstrap': {body: {settings: {theme}, projects: [], sessions: [], providers: [], auth: authenticated}},
    }});
    await app.press('label:新建项目');
    const field = 'label:项目名称';
    await app.waitFor(field);
    await app.screenshot('.tools/results/project-name-' + theme + '.png');
    expect(app.viewStyle(field)?.backgroundColor).toBe(theme === 'dark' ? '#181818ff' : '#f3f3f3ff');
    expect(app.enabled('label:保存')).toBe(false);
    await app.type(field, '培训资料');
    expect(app.value(field)).toBe('培训资料');
    expect(app.enabled('label:保存')).toBe(false);
    await app.press('label:空项目');
    expect(app.enabled('label:保存')).toBe(true);
    await app.waitFor('text:本地文件夹');
    await app.screenshot('.tools/results/project-source-' + theme + '.png');
    expect(app.spanStyle('text:本地文件夹').color).toBe(theme === 'dark' ? '#ffffffff' : '#1a1c1fff');
    await app.press('text:本地文件夹');
    await app.waitFor('text:项目文件夹');
    expect(app.value('label:项目名称')).toBe('培训资料');
    await app.press('label:取消');
    await app.press('label:设置');
    await app.waitFor('label:搜索设置');
    expect(app.viewStyle('label:搜索设置')?.backgroundColor).toBe(theme === 'dark' ? '#181818ff' : '#f3f3f3ff');
  });
}
