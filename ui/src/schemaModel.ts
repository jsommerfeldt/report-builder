// Both views use this illustrative sales model. Sample values describe the same fictional sale.
export const dimensions=['customer','product','trip','warehouse'] as const;
export type Dimension=typeof dimensions[number];
export type TableId='sales'|Dimension;
export const tableIds:readonly TableId[]=['sales',...dimensions];

interface SchemaTable {
  name:string;
  relation:string;
  caption:string;
  description:string;
  question:string;
  columns:readonly [label:string, column:string, type:string, example:string][];
}

export const tables:Record<TableId,SchemaTable>={
  sales:{
    name:'Sales',relation:'fact_sales',caption:'Value and volume',
    description:'Sales records the amount sold, credited and shipped. Use the connected tables to break those amounts down.',
    question:'How much did each company sell during the week?',
    columns:[
      ['Sales company','company','text','0001'],['Reporting date','reporting_date','date','Nov 12, 2026'],
      ['Sales','sales','decimal','$120.00'],['Shipped case equivalents','shipquantitycseq','decimal','6'],
    ],
  },
  customer:{
    name:'Customers',relation:'dim_customers',caption:'Who bought it',
    description:'A customer record describes the buyer and where goods are delivered.',
    question:'Which customer regions bought the most apples?',
    columns:[
      ['Customer name','customername','text','Orchard Market'],['Region','customerregiondescription','text','Twin Cities'],
      ['Shipping state','shippingstate','text','MN'],['Shipping ZIP','shippingzip','text','55101'],
    ],
  },
  product:{
    name:'Products',relation:'dim_products',caption:'What was sold',
    description:'A product record describes the item, its packaging and how it is classified.',
    question:'How much of our fruit sales came from apples?',
    columns:[
      ['Product description','productdesc','text','Gala apples'],['Packaging','packaging','text','40 lb case'],
      ['Commodity','commoditydescription','text','Apples'],['Department','departmentdescription','text','Fruit'],
    ],
  },
  trip:{
    name:'Trips',relation:'dim_trips',caption:'Which trip carried it',
    description:'A trip record describes a delivery run and when it was dispatched.',
    question:'How many case equivalents were carried on the Thursday route?',
    columns:[
      ['Trip number','tripnumber','text','T-204'],['Trip description','tripdescription','text','Thursday route'],
      ['Dispatch date','dispatchdate','date','Nov 12, 2026'],['Dispatch time','dispatchdatetime','timestamp','Nov 12, 2026 · 6:00 AM'],
    ],
  },
  warehouse:{
    name:'Warehouses',relation:'dim_warehouses',caption:'Where it shipped from',
    description:'A warehouse record identifies the distribution site associated with the sale.',
    question:'How many cases shipped from each warehouse?',
    columns:[
      ['Warehouse name','warehousedesc','text','North Distribution Center'],['Warehouse code','warehouse','text','N01'],
      ['Warehouse company','warehousecompany','text','0001'],
    ],
  },
};

export const joins:Record<Dimension,{key:string;description:string}>={
  customer:{key:'customer_key',description:'One customer can have many sales. Each sale links to its buyer.'},
  product:{key:'product_key',description:'One product can appear on many sales. Each sale identifies the item sold.'},
  trip:{key:'trip_key',description:'One trip can carry many sales. A sale can also have no trip assigned.'},
  warehouse:{key:'warehouse_key',description:'One warehouse can supply many sales. Each sale identifies its warehouse.'},
};

export const salesGrain=['time_key','company_key','it_key','lot_key'];
