function agenticTodosFromOutput(output) {
  const data = output && typeof output === 'object' ? output : {};
  const todos = Array.isArray(data.todos)
    ? data.todos
    : Array.isArray(data.result?.todos)
      ? data.result.todos
      : data.todo
        ? [data.todo]
        : [];
  return todos.filter((todo) => todo && typeof todo === 'object');
}

function hasAgenticTodoPlan(output) {
  return Array.isArray(output.todos) || Array.isArray(output.result?.todos) || agenticTodosFromOutput(output).length > 0;
}

function latestTodoOutput(events = []) {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index] && typeof events[index] === 'object' ? events[index] : {};
    const type = String(event.type || event.event || '').trim();
    if (type !== 'todo_snapshot') continue;
    const output = event.output && typeof event.output === 'object' ? event.output : {};
    if (hasAgenticTodoPlan(output)) return output;
  }
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index] && typeof events[index] === 'object' ? events[index] : {};
    const type = String(event.type || event.event || '').trim();
    const tool = String(event.tool || event.name || '').trim();
    if (type !== 'tool_result' || tool !== 'todo') continue;
    const output = event.output && typeof event.output === 'object' ? event.output : {};
    if (hasAgenticTodoPlan(output)) return output;
  }
  return null;
}

module.exports = { agenticTodosFromOutput, latestTodoOutput };
