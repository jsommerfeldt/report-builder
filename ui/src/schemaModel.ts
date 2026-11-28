// Illustrative sales schema shown in the 3D model.
export const dimensions=['customer','product','trip','warehouse'] as const;
export type Dimension=typeof dimensions[number];
export type TableId='sales'|Dimension;
export const tableIds:readonly TableId[]=['sales',...dimensions];

interface SchemaTable {
  name:string;
  relation:string;
  description:string;
  columns:readonly [column:string, type:string][];
}

export const tables:Record<TableId,SchemaTable>={
  sales:{
    name:'Sales',relation:'fact_sales',
    description:'Sales records the amount sold, credited and shipped. Use the connected tables to break those amounts down.',
    columns:[
      ['company','text'],['reporting_date','date'],['sales','decimal'],['shipquantitycseq','decimal'],
    ],
  },
  customer:{
    name:'Customers',relation:'dim_customers',
    description:'A customer record describes the buyer and where goods are delivered.',
    columns:[
      ['customername','text'],['customerregiondescription','text'],['shippingstate','text'],['shippingzip','text'],
    ],
  },
  product:{
    name:'Products',relation:'dim_products',
    description:'A product record describes the item, its packaging and how it is classified.',
    columns:[
      ['productdesc','text'],['packaging','text'],['commoditydescription','text'],['departmentdescription','text'],
    ],
  },
  trip:{
    name:'Trips',relation:'dim_trips',
    description:'A trip record describes a delivery run and when it was dispatched.',
    columns:[
      ['tripnumber','text'],['tripdescription','text'],['dispatchdate','date'],['dispatchdatetime','timestamp'],
    ],
  },
  warehouse:{
    name:'Warehouses',relation:'dim_warehouses',
    description:'A warehouse record identifies the distribution site associated with the sale.',
    columns:[
      ['warehousedesc','text'],['warehouse','text'],['warehousecompany','text'],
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
