import { InputsForm, pluginInputsSchema } from './InputsForm';
import type { EmbedderDescriptor, PipelineDescriptor, PipelineOptions } from '../../shared/contracts';

export function embedderAsPipelineDescriptor(
  descriptor: EmbedderDescriptor | null | undefined,
): PipelineDescriptor | null {
  if (!descriptor) return null;
  return {
    provider: descriptor.provider,
    variant: '',
    spec: descriptor.provider,
    label: descriptor.label,
    description: descriptor.description,
    installed: descriptor.installed,
    capabilities: {},
    fields: descriptor.fields || [],
    notes: descriptor.notes,
    source: descriptor.source,
  };
}

/** Blank device means CPU. A device dropdown should show that choice selected. */
export function embedderFormValues(
  descriptor: EmbedderDescriptor | null | undefined,
  values: PipelineOptions,
): PipelineOptions {
  const device = descriptor?.fields.find((field) => field.key === 'device' && field.type === 'enum');
  if (!device) return values;
  if (values.device !== undefined && values.device !== '') return values;
  const fallback = typeof device.default === 'string' && device.default
    ? device.default
    : device.choices?.[0]?.value;
  if (!fallback) return values;
  return { ...values, device: fallback };
}

export function EmbedderConfigForm({
  descriptor,
  values,
  disabled = false,
  onChange,
}: {
  descriptor: EmbedderDescriptor | null;
  values: PipelineOptions;
  disabled?: boolean;
  onChange: (next: PipelineOptions) => void;
}) {
  return (
    <InputsForm
      schema={pluginInputsSchema(embedderAsPipelineDescriptor(descriptor))}
      values={embedderFormValues(descriptor, values)}
      disabled={disabled}
      onChange={onChange}
    />
  );
}
