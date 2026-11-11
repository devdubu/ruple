import { PageHeading } from './components/page-heading';
import { buttonVariants } from './components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './components/ui/card';
import { SettingsIcon } from './icons';
import type { FeatureEntry } from './registry';
import { ThemeSelect } from './theme';

function SettingsPage({ links }: { links: FeatureEntry[] }) {
  return <div className="grid gap-6">
    <PageHeading title="설정" />
    <Card>
      <CardHeader><CardTitle>화면</CardTitle><CardDescription>기본값은 기기 설정을 따릅니다.</CardDescription></CardHeader>
      <CardContent><ThemeSelect /></CardContent>
    </Card>
    {links.length > 0 && <Card>
      <CardHeader><CardTitle>기타 화면</CardTitle></CardHeader>
      <CardContent className="flex flex-wrap gap-3">
        {links.map(({ id, path, label }) => <a key={id} href={`#${path}`} className={buttonVariants({ variant: 'secondary', size: 'sm' })}>{label}</a>)}
      </CardContent>
    </Card>}
    <Card>
      <CardHeader><CardTitle>자료 출처</CardTitle></CardHeader>
      <CardContent className="text-sm leading-relaxed text-muted-foreground">
        <p>지도: OpenFreeMap, OpenMapTiles, OpenStreetMap 기여자</p>
        <p>차량 이미지: Car Concept, Eric Chadwick, Darmstadt Graphics Group, CC BY 4.0을 수정해 사용 (<a href="licenses/car-concept-CC-BY-4.0.txt" className="underline">출처 전문</a>)</p>
      </CardContent>
    </Card>
  </div>;
}

export function createSettingsFeature(features: FeatureEntry[]): FeatureEntry {
  const links = features.filter((feature) => feature.navigation === 'none');
  return { id: 'settings', path: '/settings', label: '설정', icon: SettingsIcon, navigation: 'utility', Component: () => <SettingsPage links={links} /> };
}
