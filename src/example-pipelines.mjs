const TEXT_INPUT_SCHEMA = {
  type: 'object',
  properties: {
    text: { type: 'string', minLength: 1, maxLength: 20000, description: '要处理的文本。' },
  },
  required: ['text'],
  additionalProperties: false,
}

export const EXAMPLE_PIPELINES = [
  {
    pipeline_id: 'text_stats_json',
    name: '文本统计 JSON',
    description: '先调用文本统计，再把统计结果数据传给 JSON 摘要工具。只读，演示步骤间 data 传递。',
    input_schema: TEXT_INPUT_SCHEMA,
    steps: [
      { tool_id: 'text_stats', input: { text: '{{input.text}}' } },
      { tool_id: 'json_summary', input: { json: '{"stats": {{steps.0.data}}}' } },
    ],
    demo_grants: 'all',
  },
  {
    pipeline_id: 'text_note',
    name: '文本统计并记备注',
    description: '先统计文本，再把摘要追加到 .super-team/tool-notes.md。写入型示例，默认不授权，方便你在面板里勾选授权后试跑。',
    input_schema: TEXT_INPUT_SCHEMA,
    steps: [
      { tool_id: 'text_stats', input: { text: '{{input.text}}' } },
      { tool_id: 'note_append', input: { note: '文本统计：{{steps.0.summary}}' } },
    ],
    demo_grants: [],
  },
]
