import type { ReactNode } from 'react';
import { Card as CardRoot, CardHeader, CardTitle, CardDescription } from './ui/card';
export { Button } from './ui/button';
export { Input } from './ui/input';

export function Card({
  title,
  description,
  children,
  action,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <CardRoot className="app-card">
      <CardHeader className="card-heading">
        <div>
          <CardTitle>{title}</CardTitle>
          {description && <CardDescription>{description}</CardDescription>}
        </div>
        {action}
      </CardHeader>
      {children}
    </CardRoot>
  );
}
