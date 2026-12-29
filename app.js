const products = [
  {id:1,name:'Fresh Milk 500ml',price:85,stock:24,category:'Beverages',barcode:'616100000001'},
  {id:2,name:'Soda 500ml',price:100,stock:18,category:'Beverages',barcode:'616100000002'},
  {id:3,name:'Fresh Bread',price:65,stock:12,category:'Groceries',barcode:'616100000003'},
  {id:4,name:'Roasted Coffee',price:450,stock:8,category:'Beverages',barcode:'616100000004'},
  {id:5,name:'Chocolate Bar',price:120,stock:32,category:'Snacks',barcode:'616100000005'},
  {id:6,name:'Banana 1kg',price:95,stock:20,category:'Groceries',barcode:'616100000006'},
  {id:7,name:'Potato Crisps',price:150,stock:15,category:'Snacks',barcode:'616100000007'},
  {id:8,name:'White Rice 2kg',price:380,stock:10,category:'Groceries',barcode:'616100000008'},
  {id:9,name:'Cooking Oil 1L',price:320,stock:14,category:'Groceries',barcode:'616100000009'},
  {id:10,name:'Sugar 1kg',price:180,stock:22,category:'Groceries',barcode:'616100000010'},
  {id:11,name:'Biscuits',price:110,stock:26,category:'Snacks',barcode:'616100000011'},
  {id:12,name:'Hand Wash',price:210,stock:9,category:'Personal Care',barcode:'616100000012'},
  {id:13,name:'Bottled Water 1L',price:70,stock:36,category:'Beverages',barcode:'616100000013'},
  {id:14,name:'Tea Leaves 250g',price:190,stock:17,category:'Beverages',barcode:'616100000014'},
  {id:15,name:'Mango Juice 1L',price:220,stock:11,category:'Beverages',barcode:'616100000015'},
  {id:16,name:'Maize Flour 2kg',price:145,stock:28,category:'Groceries',barcode:'616100000016'},
  {id:17,name:'Red Beans 1kg',price:210,stock:19,category:'Groceries',barcode:'616100000017'},
  {id:18,name:'Table Salt 500g',price:55,stock:31,category:'Groceries',barcode:'616100000018'},
  {id:19,name:'Fresh Eggs Tray',price:420,stock:13,category:'Groceries',barcode:'616100000019'},
  {id:20,name:'Bath Soap',price:90,stock:40,category:'Personal Care',barcode:'616100000020'},
  {id:21,name:'Toothpaste',price:160,stock:16,category:'Personal Care',barcode:'616100000021'},
  {id:22,name:'Laundry Detergent 1kg',price:350,stock:7,category:'Personal Care',barcode:'616100000022'},
  {id:23,name:'Sanitary Pads',price:280,stock:14,category:'Personal Care',barcode:'616100000023'},
  {id:24,name:'Groundnuts 250g',price:130,stock:21,category:'Snacks',barcode:'616100000024'},
  {id:25,name:'Popcorn 100g',price:80,stock:25,category:'Snacks',barcode:'616100000025'}
];

let cart = [];
let activeCategory = 'All';
let discountAmount = 0;
let compactView = true;
let showStockCounts = false;
let heldOrders = JSON.parse(localStorage.getItem('tajiriHeldOrders') || '[]');
let activeCustomer = 'Walk-in customer';

const format = value => `KSh ${value.toLocaleString('en-KE',{minimumFractionDigits:2,maximumFractionDigits:2})}`;
function updateHeldCount(){
  const count=document.getElementById('heldCount');
  count.textContent=heldOrders.length;
  count.title=`${heldOrders.length} held order${heldOrders.length===1?'':'s'}`;
}
const grid = document.getElementById('productGrid');
const cartItems = document.getElementById('cartItems');
const searchInput = document.getElementById('product-search') || document.getElementById('searchInput');
window.PRODUCTS = products;

function escapeHtml(value){
  return String(value).replace(/[&<>'"]/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[char]));
}

function getVisibleProducts(){
  const q = searchInput.value.trim().toLowerCase();
  return products.filter(p => {
    const matchesCategory = activeCategory === 'All' || p.category === activeCategory;
    const matchesQuery = !q || p.name.toLowerCase().includes(q) || p.category.toLowerCase().includes(q) || String(p.barcode || '').toLowerCase().includes(q);
    return matchesCategory && matchesQuery;
  });
}

function renderProducts(){
  const filtered = getVisibleProducts();
  if(!filtered.length){
    const q = escapeHtml(searchInput.value.trim());
    grid.innerHTML = `<div class="empty-search">${q ? `No items match “${q}”` : 'No products in this category'}</div>`;
    return;
  }
  grid.innerHTML = filtered.map(p => `
    <button class="product-card no-image" data-id="${p.id}">
      <div class="product-header">
        <span class="product-name">${p.name}</span>
        ${p.stock <= 10 ? '<span class="badge-low-stock">Low stock</span>' : ''}
      </div>
      <span class="product-meta"><strong>${format(p.price)}</strong><small class="product-stock">${p.stock} in stock</small></span>
    </button>
  `).join('') || '<div class="no-results">No products found</div>';
}

function renderCart(){
  if(!cart.length){
    cartItems.innerHTML='<div class="empty-cart"><div class="empty-icon">⌑</div><strong>Your cart is empty</strong><span>Add products to get started</span></div>';
  }else{
    cartItems.innerHTML=cart.map(item=>`
      <div class="cart-item">
        <div class="cart-thumb">${item.name.charAt(0)}</div>
        <div class="cart-item-info"><strong>${item.name}</strong><span>${format(item.price)} each</span><input class="line-note" data-note-id="${item.id}" placeholder="Add line note" value="${item.note || ''}" /></div>
        <div class="cart-item-actions">
          <div class="qty-control"><button data-action="minus" data-id="${item.id}">−</button><span>${item.qty}</span><button data-action="plus" data-id="${item.id}">+</button></div>
          <button class="remove-item" data-action="remove" data-id="${item.id}" aria-label="Remove ${item.name}">×</button>
        </div>
      </div>`).join('');
  }
  const subtotal=cart.reduce((sum,item)=>sum+item.price*item.qty,0);
  const taxable=Math.max(0,subtotal-discountAmount);
  const tax=taxable*0.16;
  const total=taxable+tax;
  document.getElementById('subtotal').textContent=format(subtotal);
  document.getElementById('discountLine').style.display=discountAmount?'flex':'none';
  document.getElementById('discountAmount').textContent=`- ${format(discountAmount)}`;
  document.getElementById('tax').textContent=format(tax);
  document.getElementById('total').textContent=format(total);
  document.getElementById('checkoutTotal').textContent=format(total);
  const checkoutButton=document.getElementById('checkoutBtn');
  checkoutButton.disabled=!cart.length;
  checkoutButton.title=cart.length?'Complete this order':'Add products before charging';
}

function showToast(message){
  const toast=document.getElementById('toast');toast.textContent=message;toast.classList.add('show');clearTimeout(showToast.timer);showToast.timer=setTimeout(()=>toast.classList.remove('show'),2200);
}

grid.addEventListener('click',e=>{
  const card=e.target.closest('.product-card');if(!card)return;
  const product=products.find(p=>p.id===Number(card.dataset.id));
  const existing=cart.find(item=>item.id===product.id);
  if(existing&&existing.qty>=product.stock)return showToast(`Only ${product.stock} available`);
  if(existing) existing.qty++
  else cart.push({...product,qty:1});
  renderCart();showToast(`${product.name} added to order`);
});

cartItems.addEventListener('click',e=>{
  const button=e.target.closest('button[data-action]');if(!button)return;
  const item=cart.find(p=>p.id===Number(button.dataset.id));
  if(button.dataset.action==='plus'){if(item.qty>=item.stock)return showToast(`Only ${item.stock} available`);item.qty++}
  if(button.dataset.action==='minus'){item.qty--;if(item.qty<=0)cart=cart.filter(p=>p.id!==item.id)}
  if(button.dataset.action==='remove')cart=cart.filter(p=>p.id!==item.id);
  renderCart();
});
cartItems.addEventListener('input',e=>{
  if(!e.target.matches('.line-note'))return;
  const item=cart.find(p=>p.id===Number(e.target.dataset.noteId));
  if(item)item.note=e.target.value;
});

searchInput.addEventListener('input',renderProducts);
searchInput.addEventListener('keydown',e=>{
  if(e.key !== 'Enter') return;
  const q = searchInput.value.trim().toLowerCase();
  const exact = products.find(p => String(p.barcode || '').toLowerCase() === q);
  if(!exact) return showToast(q ? 'Barcode not found' : 'Enter a search term or barcode');
  const existing = cart.find(item => item.id === exact.id);
  if(existing && existing.qty >= exact.stock) return showToast(`Only ${exact.stock} available`);
  if(existing) existing.qty++
  else cart.push({...exact, qty:1});
  searchInput.value = '';
  renderProducts();
  renderCart();
  showToast(`${exact.name} added to order`);
});

document.getElementById('categoryTabs').addEventListener('click',e=>{
  const button=e.target.closest('.category');if(!button)return;
  document.querySelectorAll('.category').forEach(b=>b.classList.remove('active'));button.classList.add('active');activeCategory=button.dataset.category;renderProducts();
});

document.getElementById('filterButton').addEventListener('click',e=>{
  compactView=!compactView;grid.classList.toggle('compact',compactView);e.currentTarget.textContent=compactView?'▦':'☷';e.currentTarget.setAttribute('aria-label',compactView?'Grid view':'Compact view');showToast(compactView?'Compact text view':'Card view');
});

document.getElementById('clearCart').addEventListener('click',()=>{cart=[];discountAmount=0;document.getElementById('discountInput').value='';renderCart();});
document.getElementById('applyDiscount').addEventListener('click',()=>{
  const subtotal=cart.reduce((sum,item)=>sum+item.price*item.qty,0);
  discountAmount=Math.min(subtotal,Math.max(0,Number(document.getElementById('discountInput').value)||0));renderCart();showToast(discountAmount?'Discount applied':'Enter a discount amount');
});

const paymentModal=document.getElementById('paymentModal');
document.getElementById('checkoutBtn').addEventListener('click',()=>{document.getElementById('modalAmount').textContent=document.getElementById('total').textContent;paymentModal.classList.add('open');});
document.getElementById('closeModal').addEventListener('click',()=>paymentModal.classList.remove('open'));
document.getElementById('printReceipt').addEventListener('click',()=>{
  const total=document.getElementById('modalAmount').textContent;
  const receipt=`<html><head><title>Receipt</title><style>@page{size:80mm auto;margin:4mm}body{font-family:monospace;width:72mm;margin:0}h2{text-align:center}.line{display:flex;justify-content:space-between}.total{border-top:1px dashed #000;padding-top:6px;font-weight:bold}</style></head><body><h2>TAJIRI POS</h2><p>Order #${document.getElementById('orderNumber').textContent}</p>${cart.map(i=>`<div class="line"><span>${i.qty}× ${i.name}</span><span>${format(i.price*i.qty)}</span></div>`).join('')}<div class="line total"><span>TOTAL</span><span>${total}</span></div><p style="text-align:center">Thank you</p></body></html>`;
  const frame=document.createElement('iframe');frame.style.display='none';frame.srcdoc=receipt;document.body.appendChild(frame);frame.onload=()=>{frame.contentWindow.print();setTimeout(()=>frame.remove(),1000);};
});
document.getElementById('smsReceipt').addEventListener('click',()=>{
  const total=document.getElementById('modalAmount').textContent;
  const message=`Tajiri POS receipt: Order #${document.getElementById('orderNumber').textContent}, Total ${total}. Thank you.`;
  window.open(`sms:?&body=${encodeURIComponent(message)}`,'_blank');
});
document.querySelectorAll('.payment-option').forEach(button=>button.addEventListener('click',()=>{
  document.querySelectorAll('.payment-option').forEach(b=>b.classList.remove('active'));button.classList.add('active');
  const payment=button.dataset.payment;
  document.getElementById('cashInputWrap').style.display=(payment==='Cash'||payment==='Split')?'block':'none';
  document.getElementById('mpesaInputWrap').style.display=(payment==='M-Pesa'||payment==='Split')?'block':'none';
  document.getElementById('splitInputWrap').style.display=payment==='Split'?'block':'none';
}));

document.querySelectorAll('[data-tender]').forEach(button=>button.addEventListener('click',()=>{
  const total=parseFloat(document.getElementById('modalAmount').textContent.replace(/[^0-9.]/g,''))||0;
  const cash=button.dataset.tender==='exact'?total:Number(button.dataset.tender);
  document.getElementById('cashInput').value=cash;
  document.getElementById('changeDue').textContent=format(Math.max(0,cash-total));
}));

document.getElementById('mpesaPhone').addEventListener('input',()=>{
  if(document.getElementById('mpesaPhone').value.length>=12){
    const status=document.getElementById('mpesaStatus');status.textContent='Pending';status.className='';
  }
});
document.getElementById('retryMpesa').addEventListener('click',()=>{
  const status=document.getElementById('mpesaStatus');status.textContent='Pending';status.className='';
  setTimeout(()=>{status.textContent='Paid';status.className='paid';showToast('M-Pesa payment confirmed');},900);
});
document.getElementById('splitMpesa').addEventListener('input',e=>{
  const total=parseFloat(document.getElementById('modalAmount').textContent.replace(/[^0-9.]/g,''))||0;
  document.getElementById('splitCash').textContent=format(Math.max(0,total-(Number(e.target.value)||0)));
});

document.getElementById('completePayment').addEventListener('click',()=>{
  if(!cart.length)return;
  const payment=document.querySelector('.payment-option.active').dataset.payment;
  const total=parseFloat(document.getElementById('modalAmount').textContent.replace(/[^0-9.]/g,''))||0;
  if(payment==='Cash'&&(Number(document.getElementById('cashInput').value)||0)<total)return showToast('Cash received is too low');
  if((payment==='M-Pesa'||payment==='Split')&&document.getElementById('mpesaPhone').value.replace(/\D/g,'').length<9)return showToast('Enter a valid M-Pesa phone number');
  if(payment==='Split'&&((Number(document.getElementById('splitMpesa').value)||0)+(Number(document.getElementById('cashInput').value)||0))<total)return showToast('Split tender does not cover the total');
  const oversold=cart.find(item=>{const p=products.find(p=>p.id===item.id);return p&&item.qty>p.stock;});
  if(oversold)return showToast(`${oversold.name} stock changed. Reduce quantity.`);
  cart.forEach(item=>{const p=products.find(p=>p.id===item.id);if(p)p.stock-=item.qty;});
  const queue=JSON.parse(localStorage.getItem('tajiriOfflineSales')||'[]');
  queue.push({order:document.getElementById('orderNumber').textContent,payment,total,items:cart.map(i=>({...i})),createdAt:new Date().toISOString()});
  localStorage.setItem('tajiriOfflineSales',JSON.stringify(queue));
  paymentModal.classList.remove('open');
  cart=[];discountAmount=0;document.getElementById('cashInput').value='';document.getElementById('changeDue').textContent=format(0);renderCart();renderProducts();
  document.getElementById('orderNumber').textContent=String(Number(document.getElementById('orderNumber').textContent)+1);
  showToast(`${payment} payment completed successfully`);
});

const utilityModal=document.getElementById('utilityModal');
function openUtility(title,eyebrow,content){document.getElementById('utilityTitle').textContent=title;document.getElementById('utilityEyebrow').textContent=eyebrow;document.getElementById('utilityContent').innerHTML=content;utilityModal.classList.add('open');}
document.getElementById('closeUtilityModal').addEventListener('click',()=>utilityModal.classList.remove('open'));utilityModal.addEventListener('click',e=>{if(e.target===utilityModal)utilityModal.classList.remove('open');});

document.getElementById('customerBtn').addEventListener('click',()=>openUtility('Select customer','CUSTOMERS','<input class="utility-field" id="customerSearch" placeholder="Search customer"><div class="utility-list">'+['Walk-in customer','Amina Hassan','Peter Kamau'].map(name=>`<button class="utility-row customer-option" data-name="${name}"><strong>${name}</strong><span>›</span></button>`).join('')+'</div>'));
utilityModal.addEventListener('click',e=>{const option=e.target.closest('.customer-option');if(option){activeCustomer=option.dataset.name;document.querySelector('.customer-row strong').textContent=activeCustomer;document.querySelector('.customer-add').textContent='Change';utilityModal.classList.remove('open');showToast(`Customer changed to ${activeCustomer}`);}});

document.getElementById('holdBtn').addEventListener('click',()=>{
  if(!cart.length)return showToast('There is no order to hold');const number=document.getElementById('orderNumber').textContent;
  heldOrders.unshift({number,cart:cart.map(i=>({...i})),customer:activeCustomer,time:new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})});localStorage.setItem('tajiriHeldOrders',JSON.stringify(heldOrders));updateHeldCount();cart=[];discountAmount=0;renderCart();document.getElementById('orderNumber').textContent=String(Number(number)+1);showToast(`Order #${number} placed on hold`);
});

document.getElementById('notificationsBtn').addEventListener('click',()=>{document.getElementById('notificationDot').style.display='none';openUtility('Notifications','ACTIVITY','<div class="notification-item"><strong>Daily sales reached KSh 48,600</strong><small>Updated 12 minutes ago</small></div><div class="notification-item"><strong>Low-stock items need attention</strong><small>Review inventory</small></div>');});

document.querySelectorAll('.nav-item[data-view]').forEach(button=>button.addEventListener('click',()=>{
  document.querySelectorAll('.nav-item[data-view]').forEach(b=>b.classList.remove('active'));button.classList.add('active');
  if(button.dataset.view==='orders')openUtility('Held orders','ORDERS',heldOrders.length?`<div class="utility-list">${heldOrders.map(o=>`<button class="utility-row held-order" data-number="${o.number}"><div><strong>Order #${o.number}</strong><small>${o.customer}</small></div><strong>${format(o.cart.reduce((s,i)=>s+i.price*i.qty,0))}</strong></button>`).join('')}</div>`:'<div class="no-results">No held orders</div>');
  else if(button.dataset.view==='products')openUtility('Inventory','PRODUCTS','<div class="utility-list">'+products.map(p=>`<div class="utility-row"><div><strong>${p.name}</strong><small>${p.category}</small></div><strong>${p.stock}</strong></div>`).join('')+'</div>');
  else if(button.dataset.view==='customers')document.getElementById('customerBtn').click();
  else if(button.dataset.view==='reports')openUtility('Today’s report','REPORTS','<div class="totals"><div><span>Sales</span><strong>KSh 48,600.00</strong></div><div><span>Orders</span><strong>42</strong></div><div><span>Average sale</span><strong>KSh 1,157.14</strong></div></div>');
}));

utilityModal.addEventListener('click',e=>{const row=e.target.closest('.held-order');if(row){const order=heldOrders.find(o=>o.number===row.dataset.number);cart=order.cart.map(i=>({...i}));heldOrders=heldOrders.filter(o=>o.number!==row.dataset.number);localStorage.setItem('tajiriHeldOrders',JSON.stringify(heldOrders));updateHeldCount();renderCart();utilityModal.classList.remove('open');showToast(`Order #${row.dataset.number} restored`);}});

document.getElementById('settingsBtn').addEventListener('click',()=>openUtility('Settings','SYSTEM',`<div class="utility-list"><div class="utility-row"><div><strong>Tax rate</strong><small>VAT added</small></div><strong>16%</strong></div><div class="utility-row"><div><strong>Currency</strong><small>Kenyan Shilling</small></div><strong>KSh</strong></div><button class="utility-row" id="stockSetting"><div><strong>Show stock counts</strong><small>Inventory visibility</small></div><strong>${showStockCounts?'ON':'OFF'}</strong></button></div>`));
utilityModal.addEventListener('click',e=>{
  if(!e.target.closest('#stockSetting'))return;
  showStockCounts=!showStockCounts;
  grid.classList.toggle('show-stock',showStockCounts);
  utilityModal.classList.remove('open');
  showToast(`Stock counts ${showStockCounts?'enabled':'hidden'}`);
});

document.getElementById('profileBtn').addEventListener('click',()=>openUtility('John Mwangi','CASHIER PROFILE','<div class="profile-info"><div class="avatar">JM</div><strong>John Mwangi</strong><br><small>Cashier • Shift started 08:00</small></div>'));

grid.classList.add('compact');
document.getElementById('filterButton').textContent = '▦';
updateHeldCount();
renderProducts();renderCart();

document.addEventListener('keydown',e=>{
  if(e.key==='/' || (e.ctrlKey && e.key.toLowerCase()==='k')){e.preventDefault();searchInput.focus();searchInput.select();}
  if(e.key==='F2'){e.preventDefault();document.getElementById('discountInput').focus();}
  if(e.key==='F9'){e.preventDefault();document.getElementById('holdBtn').click();}
  if(e.key==='F12'){e.preventDefault();if(!document.getElementById('checkoutBtn').disabled)document.getElementById('checkoutBtn').click();}
});
