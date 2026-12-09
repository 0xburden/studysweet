import { SavedClient } from '@/components/result/SavedClient';
import { renderConfigFromSearchParams } from '@/lib/config';

export default async function SavedPage(props: PageProps<'/saved'>) {
  const render = renderConfigFromSearchParams(await props.searchParams);
  return <SavedClient initialRender={render} />;
}
