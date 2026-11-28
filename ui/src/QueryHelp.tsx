import React from 'react';
import {QueryModeExamples} from './QueryModeExamples';

export const fieldsHelp={
  title:'Fields Help',
  body:<div className="query-help-content">
    <ul className="query-help-list">
      <li>Click a field in <strong>Objects</strong> to add it. Use <strong>Run preview</strong> above Save to load rows.</li>
      <li>Drag fields and measures into the order you want in Preview. Turn off <strong>Simple</strong> to set <strong>Sort</strong>, <strong>Priority</strong>, and <strong>Direction</strong> for result rows.</li>
      <li>For sales totals by state, leave <strong>Shipping State</strong> as a column. On <strong>Sales</strong>, choose <strong>Convert to measure</strong> and apply <strong>Sum</strong>. Use <strong>Edit formula</strong> to change the calculation later.</li>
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
      <li>Drag a field from <strong>Objects</strong>, <strong>Fields</strong>, or <strong>Measures</strong> into <strong>Filters</strong>. You can also focus the field and press <strong>Shift+Down</strong>.</li>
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
        <li>Drop a field onto a window or its sidebar button. Hold <strong>Ctrl</strong> when dragging between <strong>Fields</strong> and <strong>Filters</strong> to keep the field in both.</li>
      </ul>
    </details>
  </div>,
};

export const measuresHelp={
  title:'Measures Help',
  body:<div className="query-help-content">
    <ul className="query-help-list">
      <li>In Fields, choose <strong>Convert to measure</strong> on a column, or drag a numeric field here from Objects. Review the formula and click <strong>Add measure</strong> to apply it.</li>
      <li>Use <strong>Count distinct</strong> to count different nonblank values. For numbers, you can also calculate a median or combine two aggregates.</li>
      <li>Use <strong>Show</strong> to include the measure in Preview. To sort by it, open <strong>Fields</strong> and turn off <strong>Simple</strong>.</li>
      <li>Drag a measure to <strong>Filters</strong> to filter the calculated result for each group.</li>
    </ul>
    <p className="query-help-example">For sales per case equivalent, divide <strong>Sum of Sales</strong> by <strong>Sum of Shipped Case Equivalents</strong>.</p>
  </div>,
};
