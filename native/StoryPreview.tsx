import { Scroll, signal, View } from 'nsh';
import { Button, Tab, Tabs } from 'nsh/base';
import { OriginalIcon } from '../DeckWiseIcon';
import { labels } from './origin/labels';
import { Text } from './Typography';

type StoryDraft = {
  title: string;
  summary: string;
  setting: string;
  characters: { name: string; description: string }[];
  objectives: string[];
  durationMinutes?: number;
  bodyPageLimit?: number;
  beats: {
    id: string;
    title: string;
    event: string;
    objective: string;
    activity: string;
    assessment?: { kind: 'quiz' | 'checkpoint'; question: string; referenceAnswer: string };
  }[];
  assumptions: string[];
};

const t = labels.coursewareStory;

function StoryDetail(props: { label: string; children: any }) {
  const expanded = signal(false);
  return <View class="gap-2">
    <Button accessibilityLabel={props.label} onPress={()=>expanded.set(!expanded())} class="min-h-8 flex-row items-center gap-2 self-start">
      <OriginalIcon name={expanded()?'IconChevronDown':'IconChevronRight'} size={13}/>
      <Text class="text-sm text-foreground">{props.label}</Text>
    </Button>
    <If when={expanded()}><View class="gap-2 pl-5">{props.children}</View></If>
  </View>;
}

export function StoryPreview(props: { draft: StoryDraft }) {
  const tab = signal<'plot' | 'design'>('plot');
  return <View class="flex-1 min-h-0 gap-4">
    <Text class="text-xl font-semibold text-foreground">{props.draft.title}</Text>
    <Tabs class="flex-row gap-4 border-b border-border">
      {(['plot','design'] as const).map(name=><Tab accessibilityLabel={t[name]} selected={tab()===name}
        onPress={()=>tab.set(name)} class="min-h-9 justify-center border-b-2 border-transparent px-1 selected:border-primary">
        <Text class={tab()===name?'text-sm font-semibold text-foreground':'text-sm text-muted-foreground'}>{t[name]}</Text>
      </Tab>)}
    </Tabs>
    <Scroll testID="story-reading" class="flex-1 min-h-0">
      <View class="gap-4 pb-3">
        <If when={tab()==='plot'}>
          <Text class="text-sm text-foreground">{props.draft.summary}</Text>
          <StoryDetail label={t.setting}>
            <Text class="text-sm text-muted-foreground">{props.draft.setting}</Text>
            <Each of={props.draft.characters}>{character=><View class="gap-1">
              <Text class="text-sm font-medium text-foreground">{character().name}</Text>
              <Text class="text-sm text-muted-foreground">{character().description}</Text>
            </View>}</Each>
          </StoryDetail>
        </If>
        <If when={tab()==='design'}>
          <View class="gap-2">
            <Text class="text-base font-medium text-foreground">{t.objectives}</Text>
            <Each of={props.draft.objectives}>{item=><Text class="text-sm text-foreground">{item()}</Text>}</Each>
            <View class="flex-row flex-wrap gap-3">
              <If when={!!props.draft.durationMinutes}><Text class="text-xs text-muted-foreground">{t.duration.replace('{{count}}',String(props.draft.durationMinutes))}</Text></If>
              <If when={!!props.draft.bodyPageLimit}><Text class="text-xs text-muted-foreground">{t.pages.replace('{{count}}',String(props.draft.bodyPageLimit))}</Text></If>
            </View>
          </View>
        </If>
        <Each of={props.draft.beats} key={beat=>beat.id}>{(beat,index)=><View class="flex-row gap-3 border-t border-border pt-4">
          <Text class="text-xs text-muted-foreground">{String(index()+1).padStart(2,'0')}</Text>
          <View class="flex-1 min-w-0 gap-2">
            <Text class="text-base font-medium text-foreground">{beat().title}</Text>
            <If when={tab()==='plot'}><Text class="text-sm text-muted-foreground">{beat().event}</Text></If>
            <If when={tab()==='design'}>
              <Text class="text-xs text-muted-foreground">{t.objective}</Text>
              <Text class="text-sm text-foreground">{beat().objective}</Text>
              <Text class="text-xs text-muted-foreground">{t.activity}</Text>
              <Text class="text-sm text-foreground">{beat().activity}</Text>
              <If when={!!beat().assessment}>
                <Text class="text-xs text-muted-foreground">{beat().assessment?.kind==='quiz'?labels.coursewareWorkflow.quizTemplate:t.checkpoint}</Text>
                <Text class="text-sm text-foreground">{beat().assessment?.question}</Text>
                <StoryDetail label={t.reference}><Text class="text-sm text-foreground">{beat().assessment?.referenceAnswer}</Text></StoryDetail>
              </If>
            </If>
          </View>
        </View>}</Each>
        <If when={tab()==='design'&&props.draft.assumptions.length>0}>
          <Text class="text-base font-medium text-foreground">{t.assumptions}</Text>
          <Each of={props.draft.assumptions}>{item=><Text class="text-sm text-muted-foreground">{item()}</Text>}</Each>
        </If>
      </View>
    </Scroll>
  </View>;
}
