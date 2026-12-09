import { JobClient } from '@/components/result/JobClient';
import { renderConfigFromSearchParams } from '@/lib/config';

export default async function JobPage(props: PageProps<'/jobs/[id]'>) {
  const { id } = await props.params;
  const render = renderConfigFromSearchParams(await props.searchParams);
  return <JobClient id={id} initialRender={render} />;
}
