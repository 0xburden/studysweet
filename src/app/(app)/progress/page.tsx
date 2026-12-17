import type { Metadata } from 'next';
import { ProgressClient } from '@/components/learning/ProgressClient';

export const metadata: Metadata = { title: 'Progress | StudySweet' };

export default function ProgressPage() {
  return <ProgressClient />;
}
