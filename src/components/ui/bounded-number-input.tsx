import { Input } from './input';
export function BoundedNumberInput({
  value,
  onValueChange,
  min,
  max,
  label,
}: {
  value: number;
  onValueChange: (value: number) => void;
  min: number;
  max: number;
  label?: string;
}) {
  return (
    <Input
      type="number"
      inputMode="numeric"
      step={1}
      min={min}
      max={max}
      value={value}
      aria-label={label}
      onChange={(event) => {
        const number = Number(event.target.value);
        if (Number.isFinite(number))
          onValueChange(Math.min(max, Math.max(min, Math.trunc(number))));
      }}
    />
  );
}
