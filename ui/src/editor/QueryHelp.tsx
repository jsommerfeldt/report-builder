import React from 'react';
import {QueryModeExamples} from './QueryModeExamples';

export const builderHelp={
  title:'Dataset builder help',
  body:<div className="query-help-content">
    <ol className="query-help-list">
      <li>In <strong>Objects</strong>, search using table and field names in any order. Open <strong>Fields</strong> to reorder or summarize your selections.</li>
      <li>Drag a field to <strong>Filters</strong> to choose which rows to keep. Drag a column or filter back onto <strong>Objects</strong> to remove it.</li>
      <li>Use <strong>Run preview</strong> under the <strong>Preview Dataset</strong> tab to see results. The same bar shows how much time is left during a timed preview.</li>
      <li>Open the <strong>Save Dataset</strong> tab to name and save your setup.</li>
    </ol>
  </div>,
};

export const fieldsHelp={
  title:'Fields Help',
  body:<div className="query-help-content">
    <ul className="query-help-list">
      <li>Pick fields in <strong>Objects</strong> and choose <strong>Run preview</strong> to see your results.</li>
      <li>Drag a field up or down to change its column <strong>Position</strong> in <strong>Preview Dataset</strong>.</li>
      <li>To sort a saved run, turn off <strong>Simple</strong>. Turn on <strong>Sort</strong> for a field and choose a <strong>Direction</strong>. <strong>Priority 1</strong> sorts first.</li>
      <li>Use <strong>Summarize…</strong> to turn a column into a measure. In PostgreSQL datasets, use <strong>Add Custom</strong> to write a SQL expression. Check <strong>Data Model</strong> for table and column names.</li>
    </ul>
    <details className="query-help-more">
      <summary>See an example with sales by state</summary>
      <QueryModeExamples/>
    </details>
  </div>,
};

export const filtersHelp={
  title:'Filters Help',
  body:<div className="query-help-content">
    <ol className="query-help-list">
      <li>Drag a column or measure from <strong>Objects</strong> or <strong>Fields</strong> into <strong>Filters</strong>. You can also focus the field and press <strong>Shift+Down</strong>.</li>
      <li>Choose a <strong>Condition</strong> and enter its values. Fields such as <strong>Shipping State</strong> also offer suggestions from their source table.</li>
      <li>Choose <strong>Apply filter</strong>, then <strong>Run preview</strong> under the <strong>Preview Dataset</strong> tab.</li>
    </ol>
    <p className="query-help-example">To keep sales shipped to MN or WI, set <strong>Shipping State</strong> to <strong>is</strong> and select <strong>MN</strong> and <strong>WI</strong>.</p>
    <details className="query-help-more">
      <summary>More filter tips</summary>
      <ul className="query-help-list">
        <li>Drop the same field again to add another rule. Each enabled rule must match. Use two comparisons on one field to set a range.</li>
        <li>For numeric <strong>is</strong> and <strong>is not</strong> filters, you can paste a row or column of numbers from a spreadsheet.</li>
        <li>For numbers, <strong>Input rows</strong> limits the rows used to calculate results. <strong>Output rows</strong> keeps results whose displayed number meets the condition.</li>
        <li><strong>Is not</strong> excludes selected values. <strong>Does not contain</strong> excludes text containing what you enter. Both skip blanks.</li>
        <li>Use the pencil to edit a filter. In the editor, turn on <strong>Aa</strong> to match capitalization.</li>
        <li>Use <strong>relative to now</strong> for a date range that updates each time you run the dataset.</li>
        <li>Drop a field onto a window or its sidebar button. Hold <strong>Ctrl</strong> when dragging between <strong>Fields</strong> and <strong>Filters</strong> to keep the field in both.</li>
      </ul>
    </details>
  </div>,
};
