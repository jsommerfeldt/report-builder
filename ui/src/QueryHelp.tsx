import React from 'react';
import {QueryModeExamples} from './QueryModeExamples';

export const columnsHelp={
  title:'Columns Help',
  body:<div className="query-help-content">
    <ul className="query-help-list">
      <li>Click a field in <strong>Objects</strong> to add it. Use <strong>Run preview</strong> above Save to load rows.</li>
      <li>Drag a column row to reorder it. Turn on <strong>Sort</strong> to order the results by that column.</li>
      <li>For totals by state, add <strong>Shipping State</strong> and <strong>Sales</strong> to a new dataset. Keep <strong>Sum</strong> selected on Sales.</li>
      <li>Choose <strong>+ Measure</strong> for a calculation such as total sales divided by shipped case equivalents. Find it again under <strong>Objects → Measures</strong>.</li>
    </ul>
    <details className="query-help-more">
      <summary>Compare detail rows and grouped totals</summary>
      <QueryModeExamples/>
    </details>
  </div>,
};

export const filtersHelp={
  title:'Filters Help',
  body:<div className="query-help-content">
    <ol className="query-help-list">
      <li>Drag a field from <strong>Objects</strong> or <strong>Columns</strong> into <strong>Filters</strong>, or focus the field and press <strong>Shift+Down</strong>.</li>
      <li>Choose a <strong>Condition</strong>, then select or enter any values it needs.</li>
      <li>Choose <strong>Apply filter</strong>, then <strong>Run preview</strong> above Save.</li>
    </ol>
    <p className="query-help-example">To keep sales shipped to MN or WI, set <strong>Shipping State</strong> to <strong>is</strong> and select <strong>MN</strong> and <strong>WI</strong>.</p>
    <details className="query-help-more">
      <summary>More filter tips</summary>
      <ul className="query-help-list">
        <li>Drop the same field again to add another rule. Each enabled rule must match. Use two comparisons on one field to set a range.</li>
        <li>For numbers, <strong>Input rows</strong> limits the rows used to calculate results. <strong>Output rows</strong> keeps results whose displayed number meets the condition.</li>
        <li><strong>Is not</strong> excludes selected values. <strong>Does not contain</strong> excludes text containing what you enter. Both skip blanks.</li>
        <li>Use the pencil to edit a filter. In the editor, turn on <strong>Aa</strong> to match capitalization.</li>
        <li>Use <strong>relative to now</strong> for a date range that updates each time you run the dataset.</li>
        <li>Drop a field onto a window or its sidebar button. Hold <strong>Ctrl</strong> when dragging between <strong>Columns</strong> and <strong>Filters</strong> to keep the field in both.</li>
      </ul>
    </details>
  </div>,
};
