import * as SelectPrimitive from '@radix-ui/react-select';
import { Check, ChevronDown, ChevronUp } from 'lucide-react';
import {
  Children,
  isValidElement,
  Fragment,
  type ComponentProps,
  type ReactNode,
  type ChangeEvent,
} from 'react';
/** shadcn/Radix select with the project's existing controlled-field interface. */
export function Select({
  children,
  value,
  defaultValue,
  onChange,
  id,
  className = '',
  disabled,
  'aria-label': label,
  name,
  required,
  ...props
}: ComponentProps<'select'>) {
  const empty = '__poehub_empty_option__';
  const options: { value: string; label: ReactNode; disabled?: boolean; group?: string }[] = [];
  function collect(nodes: ReactNode, group?: string) {
    Children.forEach(nodes, (node) => {
      if (
        !isValidElement<{
          value?: string | number;
          children?: ReactNode;
          disabled?: boolean;
          label?: string;
        }>(node)
      )
        return;
      if (node.type === Fragment) collect(node.props.children, group);
      else if (node.type === 'optgroup') collect(node.props.children, node.props.label);
      else if (node.type === 'option')
        options.push({
          value: String(node.props.value ?? node.props.children ?? ''),
          label: node.props.children,
          disabled: node.props.disabled,
          group,
        });
    });
  }
  collect(children);
  const encode = (v: unknown) =>
    v === undefined ? undefined : String(v) === '' ? empty : String(v);
  return (
    <SelectPrimitive.Root
      value={encode(value)}
      defaultValue={encode(defaultValue)}
      disabled={disabled}
      name={name}
      required={required}
      onValueChange={(next) =>
        onChange?.({
          target: { value: next === empty ? '' : next },
          currentTarget: { value: next === empty ? '' : next },
        } as ChangeEvent<HTMLSelectElement>)
      }
    >
      <SelectPrimitive.Trigger
        id={id}
        className={`ui-select-trigger ${className}`}
        aria-label={label}
        title={props.title}
        aria-describedby={props['aria-describedby']}
      >
        <SelectPrimitive.Value placeholder="请选择" />
        <SelectPrimitive.Icon>
          <ChevronDown size={13} />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          className="ui-select-content"
          position="popper"
          sideOffset={4}
          collisionPadding={8}
        >
          <SelectPrimitive.ScrollUpButton className="ui-select-scroll">
            <ChevronUp size={14} />
          </SelectPrimitive.ScrollUpButton>
          <SelectPrimitive.Viewport>
            {options.map((option, index) => (
              <SelectPrimitive.Item
                key={`${option.value}-${index}`}
                value={option.value || empty}
                disabled={option.disabled}
                className="ui-select-item"
              >
                <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
                <SelectPrimitive.ItemIndicator>
                  <Check size={13} />
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
          <SelectPrimitive.ScrollDownButton className="ui-select-scroll">
            <ChevronDown size={14} />
          </SelectPrimitive.ScrollDownButton>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}
