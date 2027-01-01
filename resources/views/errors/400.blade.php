@include('errors.page', [
    'code' => 400,
    'title' => 'Invalid address',
    'heading' => 'This address cannot be read.',
    'message' => 'Some characters in the address are damaged or not encoded as UTF-8, for example an umlaut in an old link. You can enter your search again or return to the application homepage.',
    'portalUrl' => route(request()->routeIs('portal.igsn', 'portal.igsn.*') ? 'portal.igsn' : 'portal.doi'),
    'portalLabel' => 'Enter the search again',
])
