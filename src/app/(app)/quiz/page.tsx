import type { Metadata } from 'next';
import { QuizClient } from '@/components/quiz/QuizClient';

export const metadata: Metadata = { title: 'Quiz | StudySweet' };

export default function QuizPage() {
  return <QuizClient />;
}
